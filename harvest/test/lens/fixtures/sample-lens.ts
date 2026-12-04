import type { LensDocument } from "../../../src/lens/model/lens-document.ts"
import { TODAY } from "../support/run.ts"

/**
 * Markdown that already has a My rules section, including a nested heading,
 * trailing spaces, and a later H2 that must not be kept.
 */
export const PREVIOUS = [
  "# leftover",
  "",
  "## My rules",
  "- Check the lock order.  ",
  "### Nested",
  "keep this trailing space ",
  "",
  "## Other",
  "should not survive",
  "",
].join("\n")

/**
 * A lens with one of each rendered section, plus a tuning line that stays hidden.
 */
export const sampleDocument = (): LensDocument => ({
  version: 1,
  repo: "example-org/example-repo",
  updatedAt: TODAY,
  rules: [
    {
      id: "r-1",
      statement: "Check the transaction boundary.",
      evidence: [
        { pr: 20, date: "2026-12-01", outcome: "held", source: "organic" },
        { pr: 18, date: "2026-11-20", outcome: "held", source: "organic" },
        { pr: 17, date: "2026-11-01", outcome: "held", source: "brief" },
        { pr: 16, date: "2026-10-15", outcome: "unknown", source: "organic" },
        { pr: 4, date: "2026-10-01", outcome: "conceded", source: "organic" },
      ],
    },
    {
      id: "r-2",
      statement: "Name the lock order.",
      evidence: [
        { pr: 8, date: "2026-10-01", outcome: "held", source: "organic" },
        { pr: 9, date: "2026-10-01", outcome: "held", source: "organic" },
      ],
    },
    {
      id: "r-3",
      statement: "Ask why this cache exists.",
      evidence: [{ pr: 7, date: "2026-11-01", outcome: "held", source: "organic" }],
    },
    {
      id: "r-4",
      statement: "Require a migration rollback.",
      evidence: [
        { pr: 3, date: "2026-11-01", outcome: "held", source: "organic" },
        { pr: 5, date: "2026-11-20", outcome: "conceded", source: "organic" },
        { pr: 6, date: "2026-11-25", outcome: "conceded", source: "brief" },
      ],
    },
    {
      id: "r-5",
      statement: "Flag a missing index.",
      evidence: [
        { pr: 1, date: "2026-09-03", outcome: "held", source: "organic" },
        { pr: 2, date: "2026-08-01", outcome: "held", source: "organic" },
      ],
    },
  ],
  decisions: [
    { id: "d-1", statement: "Keep the lock order.", date: "2026-11-01", pr: 7, scopes: [] },
    { id: "d-2", statement: "Use Effect for this boundary.", date: "2026-12-01", pr: 20, scopes: [] },
  ],
  tuning: [
    {
      id: "t-1",
      kind: "look-for",
      statement: "Missing index.",
      evidence: [
        { pr: 20, date: "2026-12-01", source: "feedback" },
        { pr: 18, date: "2026-11-30", source: "inferred" },
      ],
    },
    {
      id: "t-2",
      kind: "skip",
      statement: "Generated file.",
      evidence: [{ pr: 20, date: "2026-12-01", source: "feedback" }],
    },
    {
      id: "t-3",
      kind: "look-for",
      statement: "One inferred hint.",
      evidence: [{ pr: 9, date: "2026-10-01", source: "inferred" }],
    },
    {
      id: "t-4",
      kind: "style",
      statement: "Name the invariant.",
      evidence: [{ pr: 20, date: "2026-12-01", source: "feedback" }],
    },
  ],
  processed: { "7": "def", "20": "abc" },
  nextIds: { rule: 6, decision: 3, tuning: 5 },
})
