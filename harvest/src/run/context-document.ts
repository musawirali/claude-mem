import type { CodeBlock } from "../code/code-block.ts"
import { CONTEXT_BODY_CHARS, CONTEXT_REVIEW_CHARS, CONTEXT_THREAD_CHARS } from "../constants.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { isBot } from "../github/is-bot.ts"
import { isMe } from "../github/is-me.ts"
import type { ContextExtras } from "../memory/context-fields.ts"
import { flatKey, projectKey } from "../identity/project-key.ts"
import type { RelatedNote } from "../memory/rank-related.ts"
import { cutTo } from "../note/cut-body.ts"
import { fileKind } from "../path/file-kind.ts"
import { compareText } from "../sort/compare-text.ts"

/** A diff file the brief can open. */
export interface DiffPointer {
  readonly path: string
  readonly lines: number
}

/** The JSON `context` prints. Field names match the contract. */
export interface ContextDocument {
  readonly code: CodeBlock | null
  readonly codeError: string | null
  readonly pr: {
    readonly repo: string
    readonly number: number
    readonly url: string
    readonly title: string
    readonly body: string
    readonly author: string
    readonly isDraft: boolean
    readonly state: string
    readonly baseRefName: string
    readonly headRefName: string
    readonly headSha: string
    readonly additions: number
    readonly deletions: number
    readonly changedFiles: number
    readonly createdAt: string
    readonly updatedAt: string
    readonly labels: readonly string[]
    readonly ci: { readonly state: string; readonly failing: readonly string[] }
  }
  readonly files: readonly { readonly path: string; readonly additions: number; readonly deletions: number; readonly kind: string }[]
  readonly diff: DiffPointer
  readonly myReviews: readonly { readonly state: string; readonly submittedAt: string; readonly commitOid: string; readonly body: string }[]
  readonly sinceMyLastReview: null | {
    readonly commitOid: string
    readonly commits: readonly { readonly oid: string; readonly message: string; readonly date: string }[]
    readonly files: readonly { readonly path: string; readonly additions: number; readonly deletions: number }[]
    readonly diff: DiffPointer
  }
  readonly threads: readonly {
    readonly path: string
    readonly line: number
    readonly isResolved: boolean
    readonly isOutdated: boolean
    readonly byMe: boolean
    readonly startedBy: string
    readonly isBot: boolean
    readonly first: string
    readonly lastBy: string
    readonly last: string
    readonly replies: number
    readonly url: string
  }[]
  readonly comments: readonly { readonly author: string; readonly isBot: boolean; readonly createdAt: string; readonly body: string }[]
  readonly memory: {
    readonly vaultDir: string
    readonly notePath: string
    readonly briefPath: string
    readonly lensPath: string | null
    readonly projectKey: string
    readonly flatKey: string
    readonly related: readonly RelatedNote[]
  } & ContextExtras
}

/**
 * Counts lines in a diff. An empty diff has zero lines.
 */
export function diffLines(text: string): number {
  if (text.length === 0) return 0
  const parts = text.split("\n")
  return text.endsWith("\n") ? parts.length - 1 : parts.length
}

/**
 * My submitted reviews, oldest first, with bodies cut for the brief.
 */
function myReviews(pr: PullRequestRecord, login: string): ContextDocument["myReviews"] {
  const mine = pr.reviews.filter((review) => isMe(review.author, login) && review.submittedAt !== null)
  const sorted = [...mine].sort((left, right) => compareText(left.submittedAt ?? "", right.submittedAt ?? ""))
  return sorted.map((review) => ({
    state: review.state,
    submittedAt: review.submittedAt ?? "",
    commitOid: review.commitOid ?? "",
    body: cutTo(review.body, CONTEXT_REVIEW_CHARS),
  }))
}

/**
 * Every thread, with real logins. `line` is 0 when GitHub has neither line.
 */
function threads(pr: PullRequestRecord, login: string, ignore: ReadonlySet<string>): ContextDocument["threads"] {
  return pr.threads.map((thread) => {
    const comments = [...thread.comments]
    const first = comments[0]
    const last = comments[comments.length - 1]
    const byMe = comments.some((comment) => isMe(comment.author, login))
    return {
      path: thread.path,
      line: thread.line ?? thread.originalLine ?? 0,
      isResolved: thread.isResolved,
      isOutdated: thread.isOutdated,
      byMe,
      startedBy: first?.author?.login ?? "",
      isBot: first === undefined ? false : isBot(first.author, ignore),
      first: cutTo(first?.body ?? "", CONTEXT_THREAD_CHARS),
      lastBy: last?.author?.login ?? "",
      last: cutTo(last?.body ?? "", CONTEXT_THREAD_CHARS),
      replies: Math.max(0, comments.length - 1),
      url: last?.url ?? first?.url ?? "",
    }
  })
}

/** Everything `contextDocument` needs besides the live pull request fields it reads itself. */
interface ContextSource {
  readonly code: CodeBlock | null
  readonly codeError: string | null
  readonly pr: PullRequestRecord
  readonly login: string
  readonly ignore: ReadonlySet<string>
  readonly vaultDir: string
  readonly notePath: string
  readonly briefPath: string
  readonly lensPath: string | null
  readonly diff: DiffPointer
  readonly since: ContextDocument["sinceMyLastReview"]
  readonly related: readonly RelatedNote[]
  readonly recentFeedback: ContextExtras["recentFeedback"]
  readonly fileRules: ContextExtras["fileRules"]
  readonly fileDecisions: ContextExtras["fileDecisions"]
  readonly myVoice: ContextExtras["myVoice"]
  readonly projectNotes: ContextExtras["projectNotes"]
}

/**
 * The pull-request object. State is the upper-case word the contract prints.
 */
function prSection(pr: PullRequestRecord): ContextDocument["pr"] {
  const state = pr.state === "merged" ? "MERGED" : pr.state === "closed" ? "CLOSED" : "OPEN"
  return {
    repo: `${pr.owner}/${pr.repo}`,
    number: pr.number,
    url: pr.url,
    title: pr.title,
    body: cutTo(pr.body, CONTEXT_BODY_CHARS),
    author: pr.authorLogin,
    isDraft: pr.isDraft,
    state,
    baseRefName: pr.baseRefName,
    headRefName: pr.headRefName,
    headSha: pr.headSha,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
    labels: pr.labels,
    ci: { state: pr.ciState, failing: pr.ciFailing },
  }
}

/**
 * Changed files with the kind the brief uses to group them.
 */
function filesSection(pr: PullRequestRecord): ContextDocument["files"] {
  return pr.files.map((file) => ({
    path: file.path,
    additions: file.additions,
    deletions: file.deletions,
    kind: fileKind(file.path),
  }))
}

/**
 * Issue comments, cut to the thread limit. Bots stay, marked.
 */
function commentsSection(pr: PullRequestRecord, ignore: ReadonlySet<string>): ContextDocument["comments"] {
  return pr.issueComments.map((comment) => ({
    author: comment.author?.login ?? "",
    isBot: isBot(comment.author, ignore),
    createdAt: comment.createdAt,
    body: cutTo(comment.body, CONTEXT_THREAD_CHARS),
  }))
}

/**
 * Paths and related notes already resolved on disk.
 */
function memorySection(input: ContextSource): ContextDocument["memory"] {
  return {
    vaultDir: input.vaultDir,
    notePath: input.notePath,
    briefPath: input.briefPath,
    lensPath: input.lensPath,
    projectKey: projectKey(input.pr.owner, input.pr.repo),
    flatKey: flatKey(input.pr.owner, input.pr.repo),
    related: input.related,
    recentFeedback: input.recentFeedback,
    fileRules: input.fileRules,
    fileDecisions: input.fileDecisions,
    myVoice: input.myVoice,
    projectNotes: input.projectNotes,
  }
}

/**
 * Builds the context JSON from a live pull request and the memory already on disk.
 */
export function contextDocument(input: ContextSource): ContextDocument {
  const pr = input.pr
  return {
    code: input.code,
    codeError: input.codeError,
    pr: prSection(pr),
    files: filesSection(pr),
    diff: input.diff,
    myReviews: myReviews(pr, input.login),
    sinceMyLastReview: input.since,
    threads: threads(pr, input.login, input.ignore),
    comments: commentsSection(pr, input.ignore),
    memory: memorySection(input),
  }
}
