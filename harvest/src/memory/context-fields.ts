/** One unabsorbed `[feedback]` line from a brief in this repo. */
export interface RecentFeedback {
  readonly pr: number
  readonly date: string
  readonly text: string
}

/** A lens rule whose evidence overlaps this pull request's files. */
export interface FileRule {
  readonly id: string
  readonly statement: string
  readonly status: "active" | "candidate" | "weakened"
  readonly prs: number
  readonly last: string
}

/** A lens decision that overlaps this pull request's files or shares one of its scopes. */
export interface FileDecision {
  readonly id: string
  readonly statement: string
  readonly date: string
  readonly pr: number
}

/** One vault note about the project a pull request touches. */
export interface ProjectNote {
  readonly path: string
  readonly kind: "project" | "scope" | "session" | "decision" | "atom"
  readonly scope: string
  readonly date: string
}

/** One of my comments, cut so a brief can imitate it. */
export interface MyVoice {
  readonly pr: number
  readonly body: string
}

/** The memory lists `context` adds beside related notes. */
export interface ContextExtras {
  readonly recentFeedback: readonly RecentFeedback[]
  readonly fileRules: readonly FileRule[]
  readonly fileDecisions: readonly FileDecision[]
  readonly myVoice: readonly MyVoice[]
  readonly projectNotes: readonly ProjectNote[]
}

/** A decoded lens plus the mtime used to see whether a brief is newer. */
export interface LensStamp {
  readonly processed: Readonly<Record<string, string>>
  readonly mtimeMs: number
  readonly document: import("../lens/model/lens-document.ts").LensDocument
}
