import type { Actor } from "../../src/domain/actor.ts"
import type { PullRequestRecord } from "../../src/domain/pull-request-record.ts"

const ADA: Actor = { login: "ada", typename: "User" }
const GRACE: Actor = { login: "grace", typename: "User" }
const BOT: Actor = { login: "copilot-pull-request-reviewer", typename: "Bot" }

/**
 * Fifteen-line hunk. The note keeps the last twelve.
 */
function hunk(): string {
  const lines = ["@@ -1,4 +1,4 @@"]
  for (let index = 1; index <= 14; index += 1) lines.push(`line${String(index).padStart(2, "0")}`)
  return lines.join("\n")
}

/**
 * Synthetic pull request. No text here comes from a real review.
 */
export function samplePull(): PullRequestRecord {
  return {
    owner: "acme",
    repo: "widget",
    number: 12,
    title: 'Fix: handle "a" #1',
    url: "https://github.com/acme/widget/pull/12",
    state: "merged",
    authorLogin: "grace",
    baseRefName: "main",
    headRefName: "feature",
    headSha: "abcdef1234567890",
    body: "Please review @grace.",
    isDraft: false,
    createdAt: "2026-11-30T00:00:00Z",
    updatedAt: "2026-12-02T16:00:00Z",
    labels: ["bug"],
    ciState: "SUCCESS",
    ciFailing: [],
    commits: [{ oid: "abcdef1234567890", message: "fix the helper\n\nmore", date: "2026-12-02T15:30:00Z" }],
    additions: 10,
    deletions: 2,
    changedFiles: 2,
    files: [
      { path: "src/app.ts", additions: 8, deletions: 2 },
      { path: "README.md", additions: 2, deletions: 0 },
    ],
    reviews: [
      {
        author: ADA,
        state: "CHANGES_REQUESTED",
        body: "Please rename the helper.",
        submittedAt: "2026-12-01T12:00:00Z",
        createdAt: "2026-12-01T12:00:00Z",
        url: "https://github.com/acme/widget/pull/12#pullrequestreview-1",
        commitOid: "1111111111111111",
      },
      {
        author: ADA,
        state: "APPROVED",
        body: "",
        submittedAt: "2026-12-02T15:00:00Z",
        createdAt: "2026-12-02T15:00:00Z",
        url: "https://github.com/acme/widget/pull/12#pullrequestreview-2",
        commitOid: "abcdef1234567890",
      },
    ],
    threads: [
      {
        id: "t1",
        isResolved: false,
        isOutdated: false,
        path: "src/app.ts",
        line: 42,
        originalLine: 40,
        comments: [
          {
            id: "c1",
            author: ADA,
            body: "Please rename the helper.\nIt is unclear.",
            createdAt: "2026-12-01T12:00:00Z",
            url: "https://github.com/acme/widget/pull/12#discussion_r1",
            diffHunk: hunk(),
          },
          {
            id: "c2",
            author: GRACE,
            body: "Renamed it.",
            createdAt: "2026-12-01T13:00:00Z",
            url: "https://github.com/acme/widget/pull/12#discussion_r2",
            diffHunk: null,
          },
          {
            id: "c3",
            author: BOT,
            body: "Bot suggestion that must not appear.",
            createdAt: "2026-12-01T14:00:00Z",
            url: "https://github.com/acme/widget/pull/12#discussion_r3",
            diffHunk: null,
          },
        ],
      },
    ],
    issueComments: [
      {
        id: "i1",
        author: ADA,
        body: "Looks good overall.",
        createdAt: "2026-12-02T16:00:00Z",
        url: "https://github.com/acme/widget/pull/12#issuecomment-1",
        diffHunk: null,
      },
    ],
  }
}

/**
 * A pull request whose only speech is from an ignored bot.
 */
export function botOnlyPull(): PullRequestRecord {
  const sample = samplePull()
  return {
    ...sample,
    number: 13,
    reviews: [
      {
        author: BOT,
        state: "COMMENTED",
        body: "Automated note.",
        submittedAt: "2026-12-02T15:00:00Z",
        createdAt: "2026-12-02T15:00:00Z",
        url: "https://github.com/acme/widget/pull/13#pullrequestreview-1",
        commitOid: null,
      },
    ],
    threads: [],
    issueComments: [],
  }
}
