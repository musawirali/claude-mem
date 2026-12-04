import type { Actor } from "../domain/actor.ts"
import type { CommentRecord, PullRequestRecord, ReviewRecord, ThreadRecord } from "../domain/pull-request-record.ts"
import { isBot } from "../github/is-bot.ts"
import { compareText } from "../sort/compare-text.ts"

/** A login that appears in this pull request, and the name the vault will use. */
interface NameMap {
  readonly rename: (actor: Actor | null) => string
  readonly mention: (login: string) => string
}

/**
 * A GitHub login mention outside code. The character before it is kept.
 * Not after a word character, `@`, `.` or `/`. Not before `/`, a word character, or `.` plus a word character.
 */
const MENTION = /(^|[^A-Za-z0-9_@./])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))(?!\/|[A-Za-z0-9_]|\.[A-Za-z0-9_])/g

/**
 * Replaces `@login` outside fenced and inline code.
 */
function replaceMentions(text: string, mention: (login: string) => string): string {
  const fences = text.split("```")
  const mapped = fences.map((part, index) => (index % 2 === 1 ? part : replaceInline(part, mention)))
  return mapped.join("```")
}

/**
 * Leaves inline code spans alone and rewrites mentions in the text between them.
 */
function replaceInline(text: string, mention: (login: string) => string): string {
  const parts = text.split("`")
  const mapped = parts.map((part, index) => (index % 2 === 1 ? part : applyMentions(part, mention)))
  return mapped.join("`")
}

/**
 * One pass over prose. Participants become their pseudonym, bots keep the login, everyone else is `@someone`.
 */
function applyMentions(text: string, mention: (login: string) => string): string {
  MENTION.lastIndex = 0
  return text.replace(MENTION, (_full, prefix: string, login: string) => `${prefix}@${mention(login)}`)
}

/**
 * The vault name for a mention. Ignore-list bots keep the login even when they never commented.
 */
function mentionName(login: string, assigned: ReadonlyMap<string, string>, ignore: ReadonlySet<string>): string {
  const known = assigned.get(login.toLowerCase())
  if (known !== undefined) return known
  if (ignore.has(login.toLowerCase())) return login
  return "someone"
}

/**
 * Assigns `author`, `me`, bot logins, and `reviewer-N` in first-appearance order.
 */
function nameMap(pr: PullRequestRecord, me: string, ignore: ReadonlySet<string>): NameMap {
  const reviewers = new Map<string, string>()
  const assigned = new Map<string, string>()
  if (pr.authorLogin.length > 0) assigned.set(pr.authorLogin.toLowerCase(), "author")
  assigned.set(me.toLowerCase(), "me")
  const seen = new Set<string>([pr.authorLogin.toLowerCase(), me.toLowerCase()])
  const visit = (actor: Actor | null): void => {
    if (actor === null || seen.has(actor.login.toLowerCase())) return
    seen.add(actor.login.toLowerCase())
    assigned.set(actor.login.toLowerCase(), displayName(actor, pr.authorLogin, me, ignore, reviewers))
  }
  for (const review of byTime(pr.reviews)) visit(review.author)
  for (const thread of pr.threads) for (const comment of byCreated(thread.comments)) visit(comment.author)
  for (const comment of byCreated(pr.issueComments)) visit(comment.author)
  return {
    mention: (login) => mentionName(login, assigned, ignore),
    rename: (actor) => (actor === null ? "ghost" : displayName(actor, pr.authorLogin, me, ignore, reviewers)),
  }
}

/**
 * The vault name for one actor. Reviewer numbers stick for the rest of the pull request.
 */
function displayName(
  actor: Actor,
  authorLogin: string,
  me: string,
  ignore: ReadonlySet<string>,
  reviewers: Map<string, string>,
): string {
  if (actor.login.toLowerCase() === me.toLowerCase()) return "me"
  if (actor.login.toLowerCase() === authorLogin.toLowerCase()) return "author"
  if (isBot(actor, ignore)) return actor.login
  const key = actor.login.toLowerCase()
  const existing = reviewers.get(key)
  if (existing !== undefined) return existing
  const name = `reviewer-${reviewers.size + 1}`
  reviewers.set(key, name)
  return name
}

/**
 * Sorts reviews by submission time, then URL.
 */
function byTime(reviews: readonly ReviewRecord[]): readonly ReviewRecord[] {
  return [...reviews].sort((left, right) => compareText(left.submittedAt ?? left.createdAt, right.submittedAt ?? right.createdAt) || compareText(left.url, right.url))
}

/**
 * Sorts comments by creation time, then URL.
 */
function byCreated(comments: readonly CommentRecord[]): readonly CommentRecord[] {
  return [...comments].sort((left, right) => compareText(left.createdAt, right.createdAt) || compareText(left.url, right.url))
}

/**
 * Copies a comment with a pseudonymized author and a rewritten body.
 */
function renameComment(comment: CommentRecord, names: NameMap, scrub: (text: string) => string): CommentRecord {
  const body = replaceMentions(scrub(comment.body), names.mention)
  const author = comment.author === null ? null : { login: names.rename(comment.author), typename: comment.author.typename }
  return { ...comment, author, body, diffHunk: comment.diffHunk === null ? null : scrub(comment.diffHunk) }
}

/**
 * Copies a thread with renamed comments.
 */
function renameThread(thread: ThreadRecord, names: NameMap, scrub: (text: string) => string): ThreadRecord {
  return { ...thread, comments: thread.comments.map((comment) => renameComment(comment, names, scrub)) }
}

/**
 * Returns a copy whose human logins are gone from actors, the title, and every body.
 * The engineer is `me`, the pull-request author is `author`, other participants are `reviewer-N`,
 * and any other `@login` is `@someone`.
 */
export function pseudonymize(
  pr: PullRequestRecord,
  me: string,
  ignore: ReadonlySet<string>,
  scrub: (text: string) => string,
): PullRequestRecord {
  const names = nameMap(pr, me, ignore)
  const hide = (text: string) => replaceMentions(scrub(text), names.mention)
  return {
    ...pr,
    title: hide(pr.title),
    body: hide(pr.body),
    authorLogin: "author",
    reviews: pr.reviews.map((review) => ({
      ...review,
      author: review.author === null ? null : { login: names.rename(review.author), typename: review.author.typename },
      body: hide(review.body),
    })),
    threads: pr.threads.map((thread) => renameThread(thread, names, scrub)),
    issueComments: pr.issueComments.map((comment) => renameComment(comment, names, scrub)),
  }
}
