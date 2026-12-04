import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import { VOICE_MAX_CHARS } from "../../src/constants.ts"
import type { LensDocument } from "../../src/lens/model/lens-document.ts"
import type { HarvestedPr } from "../../src/model/harvested-pr.ts"
import { fileLens } from "../../src/memory/file-lens.ts"
import { myVoice } from "../../src/memory/my-voice.ts"
import { readRepoLens } from "../../src/memory/read-lens.ts"
import { selectFeedback, type FeedbackHit } from "../../src/memory/recent-feedback.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"

const TODAY = "2026-12-03"

/**
 * One feedback hit.
 */
function hit(pr: number, date: string, mtimeMs: number): FeedbackHit {
  return { pr, date, text: `noise: ${pr}`, mtimeMs }
}

/**
 * A harvested pull request with my comments and the given files.
 */
function doc(number: number, files: readonly string[], bodies: readonly { readonly who: string; readonly body: string; readonly at: string }[]): HarvestedPr {
  return {
    owner: "acme",
    repo: number === 99 ? "other" : "widget",
    number,
    title: "t",
    myLastActivity: "2026-12-01",
    reviews: [],
    threads: [{
      path: files[0] ?? "src/app.ts",
      line: 1,
      isResolved: false,
      isOutdated: false,
      comments: bodies.map((body) => ({ who: body.who, createdAt: body.at, body: body.body })),
    }],
    issueComments: [],
    files: files.map((path) => ({ path, additions: 1, deletions: 0 })),
  }
}

/**
 * A lens whose evidence points at pull request 14.
 */
/**
 * A lens whose only tuning line is a style line, so a `style` kind must decode.
 */
function styleLens(): LensDocument {
  return {
    version: 1,
    repo: "acme/widget",
    updatedAt: TODAY,
    rules: [],
    decisions: [],
    tuning: [{
      id: "t-1",
      kind: "style",
      statement: "Keep the comment short.",
      evidence: [{ pr: 1, date: "2026-12-01", source: "feedback" }],
    }],
    processed: {},
    nextIds: { rule: 1, decision: 1, tuning: 2 },
  }
}

/**
 * Decisions that disagree about scope, used by the scope-filter tests.
 */
function scopedLens(): LensDocument {
  return {
    ...lens(),
    decisions: [
      { id: "d-1", statement: "Web.", date: "2026-12-01", pr: 14, scopes: ["apps/web"] },
      { id: "d-2", statement: "Api.", date: "2026-12-02", pr: 14, scopes: ["apps/api"] },
      { id: "d-3", statement: "Repo.", date: "2026-11-01", pr: 14, scopes: [] },
      { id: "d-4", statement: "Far.", date: "2026-12-03", pr: 9, scopes: ["apps/web"] },
    ],
  }
}

/**
 * A lens whose evidence points at pull request 14.
 */
function lens(): LensDocument {
  return {
    version: 1,
    repo: "acme/widget",
    updatedAt: TODAY,
    rules: [{
      id: "r-1",
      statement: "Check the lock order.",
      evidence: [{ pr: 14, date: "2026-12-01", outcome: "held", source: "organic" }],
    }, {
      id: "r-2",
      statement: "No overlap.",
      evidence: [{ pr: 3, date: "2026-12-01", outcome: "held", source: "organic" }],
    }],
    decisions: [
      { id: "d-1", statement: "Older.", date: "2026-11-01", pr: 14, scopes: [] },
      { id: "d-2", statement: "Newer.", date: "2026-12-01", pr: 14, scopes: [] },
      { id: "d-3", statement: "Elsewhere.", date: "2026-12-02", pr: 3, scopes: [] },
    ],
    tuning: [],
    processed: { "14": "hash" },
    nextIds: { rule: 3, decision: 4, tuning: 1 },
  }
}

describe("context memory", () => {
  test("recent feedback keeps unabsorbed recent lines and drops the rest", () => {
    const recent = hit(4, "2026-12-01", 10)
    const oldSection = hit(4, "2026-01-01", 10)
    const absorbed = hit(14, "2026-12-01", 10)
    const newerBrief = hit(14, "2026-12-02", 50)
    const missingPr = hit(8, "2026-11-01", 10)
    const lensStamp = { processed: { "14": "hash" }, mtimeMs: 20 }
    expect(selectFeedback([oldSection], null, TODAY)).toEqual([])
    expect(selectFeedback([recent], null, TODAY)).toEqual([{ pr: 4, date: "2026-12-01", text: "noise: 4" }])
    expect(selectFeedback([absorbed, newerBrief, missingPr], lensStamp, TODAY).map((line) => line.pr)).toEqual([14, 8])
    expect(selectFeedback([absorbed], lensStamp, TODAY)).toEqual([])
  })

  test("file rules and decisions follow path overlap, and a missing lens is empty", () => {
    const docs = [doc(14, ["src/other.ts"], []), doc(3, ["README.md"], [])]
    const current = ["src/app.ts"]
    expect(fileLens(null, docs, current, "acme", "widget", TODAY)).toEqual({ fileRules: [], fileDecisions: [] })
    const found = fileLens(lens(), docs, current, "acme", "widget", TODAY)
    expect(found.fileRules.map((rule) => rule.id)).toEqual(["r-1"])
    expect(found.fileRules[0]?.status).toBe("candidate")
    expect(found.fileRules[0]?.prs).toBe(1)
    expect(found.fileDecisions.map((decision) => decision.id)).toEqual(["d-2", "d-1"])
  })

  test("a scope mismatch drops a decision that only shares a parent directory", () => {
    const docs = [doc(14, ["src/other.ts"], []), doc(9, ["README.md"], [])]
    const current = ["src/app.ts"]
    const document = scopedLens()
    const found = fileLens(document, docs, current, "acme", "widget", TODAY, ["apps/web"])
    expect(found.fileDecisions.map((decision) => decision.id)).toEqual(["d-4", "d-1", "d-3"])
  })

  test("an empty scope list keeps a scoped decision that overlaps files", () => {
    const docs = [doc(14, ["src/other.ts"], []), doc(9, ["README.md"], [])]
    const current = ["src/app.ts"]
    const found = fileLens(scopedLens(), docs, current, "acme", "widget", TODAY, [])
    expect(found.fileDecisions.map((decision) => decision.id)).toEqual(["d-2", "d-1", "d-3"])
  })

  test("an exact shared file keeps a decision whose scopes do not match", () => {
    const docs = [doc(14, ["apps/api/src/lib.ts"], []), doc(9, ["apps/api/src/other.ts"], [])]
    const current = ["apps/api/src/lib.ts"]
    const document = {
      ...lens(),
      decisions: [
        { id: "d-exact", statement: "Same file.", date: "2026-12-02", pr: 14, scopes: ["apps/web"] },
        { id: "d-parent", statement: "Same folder.", date: "2026-12-03", pr: 9, scopes: ["apps/web"] },
      ],
    }
    const found = fileLens(document, docs, current, "acme", "widget", TODAY, ["apps/api"])
    expect(found.fileDecisions.map((decision) => decision.id)).toEqual(["d-exact"])
  })

  test("my voice is one trimmed comment per other pull request, cut at 300", () => {
    const long = "x".repeat(VOICE_MAX_CHARS + 40)
    const docs = [
      doc(12, ["src/app.ts"], [{ who: "me", body: "this pull request stays out of the sample", at: "2026-12-03T00:00:00Z" }]),
      doc(14, ["src/app.ts"], [
        { who: "me", body: "the older comment is long enough to keep", at: "2026-01-01T00:00:00Z" },
        { who: "me", body: "the newer comment is the one that is kept", at: "2026-06-01T00:00:00Z" },
      ]),
      doc(15, ["src/app.ts"], [{ who: "me", body: "too short", at: "2026-12-01T00:00:00Z" }]),
      doc(16, ["src/app.ts"], [{ who: "me", body: long, at: "2026-07-01T00:00:00Z" }]),
      doc(99, ["src/app.ts"], [{ who: "me", body: "another repo is not part of this voice", at: "2026-12-02T00:00:00Z" }]),
    ]
    const voice = myVoice(docs, "acme", "widget", 12)
    expect(voice.map((line) => line.pr)).toEqual([16, 14])
    expect(voice[0]?.body.length).toBe(VOICE_MAX_CHARS)
    expect(voice[1]?.body).toBe("the newer comment is the one that is kept")
  })

  test("a missing or unreadable lens is logged and returns null", async () => {
    const root = mkdtempSync(join(tmpdir(), "harvest-lens-"))
    const lines: string[] = []
    const logger = Layer.succeed(VaultLogger, { log: (message) => Effect.sync(() => { lines.push(message) }) })
    const run = (vault: string) => Effect.runPromise(readRepoLens(vault, "acme/widget").pipe(
      Effect.provide(Layer.mergeAll(logger, nodeServices)),
    ))
    try {
      expect(await run(root)).toBeNull()
      const file = join(root, "20-Projects", "acme", "widget", "review-lens.json")
      mkdirSync(join(file, ".."), { recursive: true })
      writeFileSync(file, "{")
      expect(await run(root)).toBeNull()
      expect(lines.some((line) => line.startsWith("lens missing"))).toBe(true)
      expect(lines.some((line) => line.startsWith("lens unreadable"))).toBe(true)
      writeFileSync(file, `${JSON.stringify(styleLens())}\n`)
      const decoded = await run(root)
      expect(decoded?.document.tuning[0]?.kind).toBe("style")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
