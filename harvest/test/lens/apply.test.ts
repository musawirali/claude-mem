import { describe, expect, test } from "bun:test"
import path from "node:path"
import { lensApply } from "../../src/lens/index.ts"
import { encodeLens } from "../../src/lens/apply/encode-lens.ts"
import { attemptsPath, lensJsonFile, lensMdFile, pendingPath } from "../../src/lens/paths.ts"
import { OUT_MAX_BYTES } from "../../src/lens/constants.ts"
import { emptyLens } from "../../src/lens/model/lens-document.ts"
import type { LensDocument } from "../../src/lens/model/lens-document.ts"
import { PREVIOUS } from "./fixtures/sample-lens.ts"
import { digest, makeHome, readText, removeHome, writeText, type Home } from "./support/home.ts"
import { OWNER, PROJECT, REPO, prepareChanged, writeHarvest } from "./support/sample.ts"
import { isInvalid, runFail, runLens, TODAY } from "./support/run.ts"

describe("apply", () => {
  test("is idempotent, replaces a PR outcome, and preserves My rules without json", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2026-12-01")
      await writeText(lensMdFile(home.vault, PROJECT), PREVIOUS)
      const prepared = await prepareChanged(home, [`${OWNER}/${REPO}#10`])
      const batch = prepared.batches[0] ?? stop("no batch")
      const inText = await readText(batch.in)
      const outText = pretty(validOut("held"))
      await writeText(batch.out, outText)
      const first = await runLens(apply(home, batch.in))
      expect(first.rules).toEqual({ active: 0, candidates: 1, weakened: 0 })
      expect(first.decisions).toBe(0)
      expect(first.tuning).toBe(0)
      const json = await readText(lensJsonFile(home.vault, PROJECT))
      const markdown = await readText(lensMdFile(home.vault, PROJECT))
      expect(first.bytes).toBe(new TextEncoder().encode(markdown).byteLength)
      expect(markdown).toContain("## My rules\n- Check the lock order.  \n### Nested\nkeep this trailing space \n\n")
      expect(markdown.includes("## Other")).toBe(false)
      await writeText(batch.in, inText)
      await writeText(batch.out, outText)
      await runLens(apply(home, batch.in))
      expect(await readText(lensJsonFile(home.vault, PROJECT))).toBe(json)
      expect(await readText(lensMdFile(home.vault, PROJECT))).toBe(markdown)
      await writeText(batch.in, inText)
      await writeText(batch.out, pretty(validOut("conceded")))
      await runLens(apply(home, batch.in))
      const replaced = await readText(lensJsonFile(home.vault, PROJECT))
      expect(replaced.includes("\"outcome\": \"conceded\"")).toBe(true)
      expect(replaced.includes("\"outcome\": \"held\"")).toBe(false)
    } finally {
      await removeHome(home)
    }
  })

  test("preserves My rules when json already exists", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 11, "2026-12-02")
      const existing = emptyLens(PROJECT, TODAY)
      await writeText(lensJsonFile(home.vault, PROJECT), encodeLens(existing))
      await writeText(lensMdFile(home.vault, PROJECT), PREVIOUS)
      const prepared = await prepareChanged(home, [`${OWNER}/${REPO}#11`])
      const batch = prepared.batches[0] ?? stop("no batch")
      await writeText(batch.out, pretty(validOut("held", 11, "2026-12-02")))
      await runLens(apply(home, batch.in))
      const markdown = await readText(lensMdFile(home.vault, PROJECT))
      expect(markdown).toContain("keep this trailing space \n\n")
      expect(markdown.includes("# leftover")).toBe(false)
    } finally {
      await removeHome(home)
    }
  })

  test("rejects every invalid classifier file without touching the lens", async () => {
    for (const item of rejections()) {
      await expectRejected(item)
    }
  })

  test("keeps a years-old candidate and stays idempotent", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2023-12-03")
      const prepared = await prepareChanged(home, [`${OWNER}/${REPO}#10`])
      const batch = prepared.batches[0] ?? stop("no batch")
      const inText = await readText(batch.in)
      const outText = pretty(validOut("held", 10, "2023-12-03"))
      await writeText(batch.out, outText)
      await runLens(apply(home, batch.in))
      const json = await readText(lensJsonFile(home.vault, PROJECT))
      expect(json).toContain("Check transactions.")
      expect(json).toContain("\"rule\": 2")
      await writeText(batch.in, inText)
      await writeText(batch.out, outText)
      await runLens(apply(home, batch.in))
      expect(await readText(lensJsonFile(home.vault, PROJECT))).toBe(json)
    } finally {
      await removeHome(home)
    }
  })

  test("keeps other repos in pending.txt and clears a rejection after success", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2026-12-01")
      const prepared = await prepareChanged(home, [`${OWNER}/${REPO}#10`])
      const batch = prepared.batches[0] ?? stop("no batch")
      await runFail(apply(home, batch.in))
      expect(countOf(JSON.parse(await readText(attemptsPath(home.state))), `${PROJECT}#10`)).toBe(1)
      await writeText(pendingPath(home.state), `${OWNER}/acme-web#8\n${OWNER}/${REPO}#10\n`)
      await writeText(batch.out, pretty(validOut("held")))
      await runLens(apply(home, batch.in))
      expect(await readText(pendingPath(home.state))).toBe(`${OWNER}/acme-web#8\n`)
      expect(await readText(attemptsPath(home.state))).toBe("{}\n")
    } finally {
      await removeHome(home)
    }
  })

  test("rejects a missing, oversized, or non-JSON out file and records the attempt", async () => {
    const home = await makeHome()
    try {
      await writeText(inPath(home), pretty(standardIn()))
      const missing = await runFail(apply(home, inPath(home)))
      if (!isInvalid(missing)) throw new Error(shown(missing))
      expect(missing.reason).toContain("missing out file")
      expect(countOf(JSON.parse(await readText(attemptsPath(home.state))), `${PROJECT}#10`)).toBe(1)
      await writeText(outPath(home), "not json")
      const bad = await runFail(apply(home, inPath(home)))
      if (!isInvalid(bad)) throw new Error(shown(bad))
      expect(bad.reason).toContain("invalid JSON")
      expect(countOf(JSON.parse(await readText(attemptsPath(home.state))), `${PROJECT}#10`)).toBe(2)
      await writeText(outPath(home), "x".repeat(OUT_MAX_BYTES + 1))
      const huge = await runFail(apply(home, inPath(home)))
      if (!isInvalid(huge)) throw new Error(shown(huge))
      expect(huge.reason).toContain(`exceeds ${OUT_MAX_BYTES}`)
      expect(huge.reason.includes("invalid JSON")).toBe(false)
      expect(await readText(lensJsonFile(home.vault, PROJECT)).catch(() => "")).toBe("")
    } finally {
      await removeHome(home)
    }
  })

  test("rejects a hyphenated repo prefix and a .. repo without writing the lens", async () => {
    const home = await makeHome()
    try {
      const mismatched = path.join(home.state, "lens", OWNER, "example-repo-api-1.in.json")
      await writeText(mismatched, pretty(standardIn()))
      await writeText(mismatched.replace(".in.json", ".out.json"), pretty(baseOut([])))
      const prefix = await runFail(apply(home, mismatched))
      if (!isInvalid(prefix)) throw new Error(shown(prefix))
      expect(prefix.reason).toContain("does not match")
      const escaped = path.join(home.state, "lens", "..-1.in.json")
      await writeText(escaped, pretty({
        repo: "..",
        lens: { rules: [], decisions: [], tuning: [] },
        prs: [prEntry(10, "2026-12-01")],
      }))
      const parent = await runFail(apply(home, escaped))
      if (!isInvalid(parent)) throw new Error(shown(parent))
      expect(await readText(path.join(home.vault, "review-lens.json")).catch(() => "")).toBe("")
      expect(await readText(lensJsonFile(home.vault, PROJECT)).catch(() => "")).toBe("")
    } finally {
      await removeHome(home)
    }
  })

  test("re-applies a merge and replaces id that the batch lens showed", async () => {
    const home = await makeHome()
    try {
      const seed: LensDocument = {
        ...emptyLens(PROJECT, TODAY),
        rules: [{
          id: "r-1",
          statement: "Keep.",
          evidence: [{ pr: 1, date: "2026-12-01", outcome: "held", source: "organic" }],
        }],
        nextIds: { rule: 6, decision: 6, tuning: 1 },
      }
      await writeText(lensJsonFile(home.vault, PROJECT), encodeLens(seed))
      const input = seenInput()
      const output = seenOutput()
      await writeText(inPath(home), pretty(input))
      await writeText(outPath(home), pretty(output))
      await runLens(apply(home, inPath(home)))
      const once = await readText(lensJsonFile(home.vault, PROJECT))
      expect(once).toContain("Combined.")
      expect(once).toContain("Newer.")
      await writeText(inPath(home), pretty(input))
      await writeText(outPath(home), pretty(output))
      await runLens(apply(home, inPath(home)))
      expect(await readText(lensJsonFile(home.vault, PROJECT))).toBe(once)
    } finally {
      await removeHome(home)
    }
  })

  test("drops a bad pending line, keeps the others, and still applies", async () => {
    const home = await makeHome()
    try {
      await writeText(inPath(home), pretty(standardIn()))
      await writeText(outPath(home), pretty(baseOut([])))
      await writeText(pendingPath(home.state), `nope\n${OWNER}/other-repo#8\n${OWNER}/${REPO}#10\n`)
      const logged = await capture(() => runLens(apply(home, inPath(home))))
      expect(logged.stderr).toContain("ERROR bad pending line: nope")
      expect(await readText(pendingPath(home.state))).toBe(`${OWNER}/other-repo#8\n`)
      expect(await readText(lensJsonFile(home.vault, PROJECT))).toContain(`"repo": "${PROJECT}"`)
      expect(await readText(attemptsPath(home.state)).catch(() => "")).toBe("")
    } finally {
      await removeHome(home)
    }
  })

  test("keeps the first two decisions, logs the rest, and applies twice to the same bytes", async () => {
    const home = await makeHome()
    try {
      const input = standardIn()
      const output = decisionOut()
      await writeText(inPath(home), pretty(input))
      await writeText(outPath(home), pretty(output))
      const logged = await capture(() => runLens(apply(home, inPath(home))))
      expect(logged.stderr).toContain(`left out 2 decisions for ${PROJECT}#10`)
      const json = await readText(lensJsonFile(home.vault, PROJECT))
      const markdown = await readText(lensMdFile(home.vault, PROJECT))
      expect(json).toContain("First.")
      expect(json).toContain("Second.")
      expect(json.includes("Third.")).toBe(false)
      expect(json.includes("Fourth.")).toBe(false)
      expect(json).toContain("\"decision\": 3")
      expect(markdown).toContain("prs_reviewed: 1\n")
      await writeText(inPath(home), pretty(input))
      await writeText(outPath(home), pretty(output))
      await runLens(apply(home, inPath(home)))
      expect(await readText(lensJsonFile(home.vault, PROJECT))).toBe(json)
      expect(await readText(lensMdFile(home.vault, PROJECT))).toBe(markdown)
    } finally {
      await removeHome(home)
    }
  })
})

/** Runs one rejection case in its own temp directory. */
const expectRejected = async (item: Rejection): Promise<void> => {
  const home = await makeHome()
  try {
    if (item.seed !== undefined) {
      await writeText(lensJsonFile(home.vault, PROJECT), encodeLens(item.seed))
    }
    await writeText(inPath(home), pretty(item.input ?? standardIn()))
    await writeText(outPath(home), pretty(item.output))
    const vaultBefore = await digest(home.vault)
    const inBefore = await readText(inPath(home))
    const outBefore = await readText(outPath(home))
    const error = await runFail(apply(home, inPath(home)))
    if (!isInvalid(error)) {
      throw new Error(`${item.name}: ${shown(error)}`)
    }
    expect(error.reason, item.name).toContain(item.reason)
    expect(await digest(home.vault), item.name).toBe(vaultBefore)
    expect(await readText(inPath(home)), item.name).toBe(inBefore)
    expect(await readText(outPath(home)), item.name).toBe(outBefore)
    const attempts: unknown = JSON.parse(await readText(attemptsPath(home.state)))
    for (const pr of prNumbers(item.input ?? standardIn())) {
      expect(countOf(attempts, `${PROJECT}#${pr}`), item.name).toBe(1)
    }
  } finally {
    await removeHome(home)
  }
}

/** One validation case. `reason` is a substring of the typed error. */
interface Rejection {
  readonly name: string
  readonly reason: string
  readonly input?: unknown
  readonly output: unknown
  readonly seed?: LensDocument
}

/** The batch input used when a case does not supply its own. */
const standardIn = (): unknown => ({
  repo: PROJECT,
  lens: { rules: [], decisions: [], tuning: [] },
  prs: [prEntry(10, "2026-12-01")],
})

/** One prepared PR with empty review text. */
const prEntry = (pr: number, date: string): unknown => ({
  pr,
  title: `PR ${pr}`,
  lastActivity: date,
  verdicts: [],
  threads: [],
  myComments: [],
  briefs: [],
  posted: [],
})

/** A valid output that creates one rule. */
const validOut = (
  outcome: "held" | "conceded",
  pr = 10,
  date = "2026-12-01",
): unknown => ({
  repo: PROJECT,
  prs: [{
    pr,
    date,
    items: [{ type: "rule", newKey: "n1", statement: "Check transactions.", outcome, source: "organic" }],
  }],
  rewords: [],
  merges: [],
})

/** Every §6c failure that must leave the disk unchanged. */
const rejections = (): readonly Rejection[] => [
  { name: "missing pr", reason: "missing pr 11", input: twoPrs(), output: file([itemPr(10)]) },
  { name: "unknown pr", reason: "unknown pr 99", output: file([itemPr(99)]) },
  { name: "duplicate pr", reason: "duplicate pr 10", output: file([itemPr(10), itemPr(10)]) },
  { name: "date mismatch", reason: "does not match", output: file([itemPr(10, "2026-11-01")]) },
  { name: "unknown rule", reason: "unknown ruleId r-3", output: baseOut([ruleItem("r-3")]) },
  { name: "unknown tuning", reason: "unknown tuningId t-1", output: baseOut([tuningItem("t-1", "feedback")]) },
  { name: "unknown replaces", reason: "unknown replaces d-1", output: baseOut([decisionItem("d-1")]) },
  { name: "unknown keep", reason: "unknown merge keep r-1", output: mergeOut("r-1", ["r-2"]) },
  { name: "unknown drop", reason: "unknown merge drop r-9", seed: keepOnly(), output: mergeOut("r-1", ["r-9"]) },
  { name: "both rule fields", reason: "ruleId", output: baseOut([bothRuleFields()]) },
  { name: "neither rule field", reason: "rule", output: baseOut([{ type: "rule", outcome: "held", source: "organic" }]) },
  { name: "inferred skip", reason: "inferred skip", output: baseOut([newSkip("inferred")]) },
  { name: "inferred skip on a skip line", reason: "inferred skip", seed: skipLine(), output: baseOut([tuningItem("t-1", "inferred")]) },
  { name: "inferred style", reason: "inferred style", output: baseOut([newStyle("inferred")]) },
  { name: "inferred style on a style line", reason: "inferred style", seed: styleLine(), output: baseOut([tuningItem("t-1", "inferred")]) },
  { name: "bad enum", reason: "outcome", output: baseOut([{ type: "rule", newKey: "n1", statement: "X.", outcome: "maybe", source: "organic" }]) },
  { name: "repo mismatch", reason: "does not match", output: { ...baseOut([]), repo: "globex/other" } },
  { name: "lens repo mismatch", reason: "lens repo", seed: emptyLens("example-org/other", TODAY), output: baseOut([]) },
  { name: "duplicate item", reason: "duplicate rule:r-1", seed: keepOnly(), output: baseOut([ruleItem("r-1"), ruleItem("r-1")]) },
  { name: "newKey conflict", reason: "two statements", input: twoPrs(), output: conflictingKeys() },
  { name: "cites a dropped rule", reason: "which this file drops", seed: twoRules(), output: dropAndCite() },
  { name: "missing rewords", reason: "rewords", output: { repo: PROJECT, prs: [itemPr(10)], merges: [] } },
  { name: "excess field", reason: "extra", output: { ...baseOut([]), extra: true } },
  { name: "whitespace statement", reason: "whitespace", output: baseOut([newRule("   ")]) },
  { name: "newline statement", reason: "one line", output: baseOut([newRule("Check.\nMore")]) },
  { name: "long statement", reason: "at most 500", output: baseOut([newRule("a".repeat(501))]) },
  { name: "long newKey", reason: "at most 64", output: baseOut([newRule("Check.", "n".repeat(65))]) },
  { name: "too many items", reason: "at most 100", output: baseOut(Array.from({ length: 101 }, (_, index) => newRule(`Rule ${index}.`, `n${index}`))) },
  { name: "too many drops", reason: "at most 20", output: mergeOut("r-1", Array.from({ length: 21 }, (_, index) => `r-${index + 1}`)) },
  { name: "calendar date", reason: "not a calendar date", output: file([itemPr(10, "2026-02-31")]) },
  { name: "self-drop", reason: "drops its own keep", seed: keepOnly(), output: mergeOut("r-1", ["r-1"]) },
  { name: "duplicate keep", reason: "duplicate merge keep", seed: twoRules(), output: twoMerges([{ keep: "r-1", drop: ["r-2"] }, { keep: "r-1", drop: ["r-2"] }]) },
  { name: "duplicate drop", reason: "duplicate merge drop", seed: twoRules(), output: mergeOut("r-1", ["r-2", "r-2"]) },
  { name: "chained merge", reason: "also dropped", seed: threeRules(), output: twoMerges([{ keep: "r-1", drop: ["r-2"] }, { keep: "r-2", drop: ["r-3"] }]) },
  { name: "reword of a merge", reason: "conflicts with a merge", seed: twoRules(), output: rewordAndMerge() },
  { name: "duplicate new statements", reason: "repeats", output: baseOut([newRule("Same.", "n1"), newRule("Same.", "n2")]) },
  { name: "duplicate tuning statements", reason: "repeats", output: baseOut([newTuning("n1"), newTuning("n2")]) },
  { name: "hallucinated drop", reason: "unknown merge drop r-4", seed: highRuleCounter(), output: mergeOut("r-1", ["r-4"]) },
  { name: "hallucinated replaces", reason: "unknown replaces d-2", seed: highDecisionCounter(), output: baseOut([decisionItem("d-2")]) },
]

/** Two input PRs, so a missing one can be detected. */
const twoPrs = (): unknown => ({
  repo: PROJECT,
  lens: { rules: [], decisions: [], tuning: [] },
  prs: [prEntry(10, "2026-12-01"), prEntry(11, "2026-12-02")],
})

/** The fields every classifier file in these cases shares. */
interface OutFile {
  readonly repo: string
  readonly prs: readonly unknown[]
  readonly rewords: readonly unknown[]
  readonly merges: readonly unknown[]
}

/** Four decisions with a rule between the first and the second. Only the first two decisions are kept. */
const decisionOut = (): unknown => ({
  repo: PROJECT,
  prs: [{
    pr: 10,
    date: "2026-12-01",
    items: [
      { type: "decision", statement: "First." },
      { type: "rule", newKey: "n1", statement: "Check.", outcome: "held", source: "organic" },
      { type: "decision", statement: "Second." },
      { type: "decision", statement: "Third." },
      { type: "decision", statement: "Fourth." },
    ],
  }],
  rewords: [],
  merges: [],
})

/** An output shell around one PR's items. */
const baseOut = (items: readonly unknown[]): OutFile => ({
  repo: PROJECT,
  prs: [{ pr: 10, date: "2026-12-01", items }],
  rewords: [],
  merges: [],
})

/** An output shell around complete PR objects. */
const file = (prs: readonly unknown[]): unknown => ({
  repo: PROJECT,
  prs,
  rewords: [],
  merges: [],
})

/** A PR object with no items. */
const itemPr = (pr: number, date = "2026-12-01"): unknown => ({ pr, date, items: [] })

/** An existing-rule item. */
const ruleItem = (ruleId: string): unknown => ({ type: "rule", ruleId, outcome: "held", source: "organic" })

/** An existing-tuning item. */
const tuningItem = (tuningId: string, source: string): unknown => ({ type: "tuning", tuningId, source })

/** A decision that replaces an id. */
const decisionItem = (replaces: string): unknown => ({ type: "decision", statement: "Newer.", replaces })

/** A new inferred or feedback style line. */
const newStyle = (source: string): unknown => ({
  type: "tuning",
  newKey: "n3",
  kind: "style",
  statement: "Name the invariant.",
  source,
})

/** A new inferred or feedback skip. */
const newSkip = (source: string): unknown => ({
  type: "tuning",
  newKey: "n2",
  kind: "skip",
  statement: "Generated.",
  source,
})

/** A rule item that carries both an id and a new key. */
const bothRuleFields = (): unknown => ({
  type: "rule",
  ruleId: "r-1",
  newKey: "n1",
  statement: "Both.",
  outcome: "held",
  source: "organic",
})

/** A merge that names keep and drop, with an empty PR. */
const mergeOut = (keep: string, drop: readonly string[]): unknown => ({
  repo: PROJECT,
  prs: [itemPr(10)],
  rewords: [],
  merges: [{ keep, drop, statement: "Combined." }],
})

/** The same newKey with two statements. */
const conflictingKeys = (): unknown => ({
  repo: PROJECT,
  prs: [
    { pr: 10, date: "2026-12-01", items: [{ type: "rule", newKey: "n1", statement: "One.", outcome: "held", source: "organic" }] },
    { pr: 11, date: "2026-12-02", items: [{ type: "rule", newKey: "n1", statement: "Two.", outcome: "held", source: "organic" }] },
  ],
  rewords: [],
  merges: [],
})

/** A merge that drops r-2 while an item still cites it. */
const dropAndCite = (): unknown => ({
  repo: PROJECT,
  prs: [{ pr: 10, date: "2026-12-01", items: [ruleItem("r-2")] }],
  rewords: [],
  merges: [{ keep: "r-1", drop: ["r-2"], statement: "Combined." }],
})

/** A lens that has r-1 only. */
const keepOnly = (): LensDocument => ({
  ...emptyLens(PROJECT, TODAY),
  rules: [{ id: "r-1", statement: "Keep.", evidence: [{ pr: 1, date: "2026-12-01", outcome: "held", source: "organic" }] }],
  nextIds: { rule: 2, decision: 1, tuning: 1 },
})

/** A lens with r-1 and r-2. */
const twoRules = (): LensDocument => ({
  ...emptyLens(PROJECT, TODAY),
  rules: [
    { id: "r-1", statement: "Keep.", evidence: [{ pr: 1, date: "2026-12-01", outcome: "held", source: "organic" }] },
    { id: "r-2", statement: "Drop.", evidence: [{ pr: 2, date: "2026-12-01", outcome: "held", source: "organic" }] },
  ],
  nextIds: { rule: 3, decision: 1, tuning: 1 },
})

/** A new rule item. `newKey` defaults to one short key. */
const newRule = (statement: string, newKey = "n1"): unknown => ({
  type: "rule",
  newKey,
  statement,
  outcome: "held",
  source: "organic",
})

/** A new inferred look-for line. */
const newTuning = (newKey: string): unknown => ({
  type: "tuning",
  newKey,
  kind: "look-for",
  statement: "Look for handlers.",
  source: "inferred",
})

/** Two merge instructions, each with the same statement. */
const twoMerges = (merges: readonly { readonly keep: string; readonly drop: readonly string[] }[]): unknown => ({
  repo: PROJECT,
  prs: [itemPr(10)],
  rewords: [],
  merges: merges.map((merge) => ({ ...merge, statement: "Combined." })),
})

/** A reword of the rule a merge also keeps. */
const rewordAndMerge = (): unknown => ({
  repo: PROJECT,
  prs: [itemPr(10)],
  rewords: [{ ruleId: "r-1", statement: "Clearer." }],
  merges: [{ keep: "r-1", drop: ["r-2"], statement: "Combined." }],
})

/** Three live rules, so a chained merge can name each of them. */
const threeRules = (): LensDocument => ({
  ...emptyLens(PROJECT, TODAY),
  rules: [1, 2, 3].map((number) => ({
    id: `r-${number}`,
    statement: `Rule ${number}.`,
    evidence: [{ pr: number, date: "2026-12-01", outcome: "held" as const, source: "organic" as const }],
  })),
  nextIds: { rule: 4, decision: 1, tuning: 1 },
})

/** r-1 is live and the counter is high enough that r-4 looks allocated. */
const highRuleCounter = (): LensDocument => ({
  ...keepOnly(),
  nextIds: { rule: 6, decision: 1, tuning: 1 },
})

/** No d-2, but the counter is past it. */
const highDecisionCounter = (): LensDocument => ({
  ...emptyLens(PROJECT, TODAY),
  nextIds: { rule: 1, decision: 6, tuning: 1 },
})

/** A batch whose lens section still shows the ids a previous apply deleted. */
const seenInput = (): unknown => ({
  repo: PROJECT,
  lens: {
    rules: [
      { id: "r-1", statement: "Keep.", status: "active", prs: 1 },
      { id: "r-4", statement: "Gone.", status: "active", prs: 1 },
    ],
    decisions: [{ id: "d-2", statement: "Old.", date: "2026-11-01" }],
    tuning: [],
  },
  prs: [prEntry(10, "2026-12-01")],
})

/** A merge and a replacement that cite those shown ids. */
const seenOutput = (): unknown => ({
  repo: PROJECT,
  prs: [{
    pr: 10,
    date: "2026-12-01",
    items: [{ type: "decision", statement: "Newer.", replaces: "d-2" }],
  }],
  rewords: [],
  merges: [{ keep: "r-1", drop: ["r-4"], statement: "Combined." }],
})

/** PR numbers in a batch input object. */
const prNumbers = (input: unknown): number[] => {
  if (typeof input !== "object" || input === null || !Object.hasOwn(input, "prs")) {
    return []
  }
  const prs = Object.getOwnPropertyDescriptor(input, "prs")?.value
  if (!Array.isArray(prs)) {
    return []
  }
  const numbers: number[] = []
  for (const pr of prs) {
    if (typeof pr !== "object" || pr === null || !Object.hasOwn(pr, "pr")) {
      continue
    }
    const number = Object.getOwnPropertyDescriptor(pr, "pr")?.value
    if (typeof number === "number") {
      numbers.push(number)
    }
  }
  return numbers
}

/** The rejection count stored for one attempts.json key. */
const countOf = (value: unknown, key: string): number | undefined => {
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) {
    return undefined
  }
  const entry = Object.getOwnPropertyDescriptor(value, key)?.value
  if (typeof entry !== "object" || entry === null || !Object.hasOwn(entry, "count")) {
    return undefined
  }
  const count = Object.getOwnPropertyDescriptor(entry, "count")?.value
  return typeof count === "number" ? count : undefined
}

/** A skip line the classifier must not extend with inferred evidence. */
const skipLine = (): LensDocument => ({
  ...emptyLens(PROJECT, TODAY),
  tuning: [{
    id: "t-1",
    kind: "skip",
    statement: "Generated.",
    evidence: [{ pr: 1, date: "2026-12-01", source: "feedback" }],
  }],
  nextIds: { rule: 1, decision: 1, tuning: 2 },
})

/** A lens whose only tuning line is a style line. */
const styleLine = (): LensDocument => ({
  ...emptyLens(PROJECT, TODAY),
  tuning: [{
    id: "t-1",
    kind: "style",
    statement: "Name the invariant.",
    evidence: [{ pr: 1, date: "2026-12-01", source: "feedback" }],
  }],
  nextIds: { rule: 1, decision: 1, tuning: 2 },
})

/** The apply effect for a batch file in this home. */
/** Collects stderr while `run` executes. Apply logs a bad pending line there. */
const capture = async <T>(run: () => Promise<T>): Promise<{ readonly value: T; readonly stderr: string }> => {
  const notes: string[] = []
  const previous = process.stderr.write
  process.stderr.write = (chunk: string | Uint8Array): boolean => {
    notes.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
    return true
  }
  try {
    return { value: await run(), stderr: notes.join("") }
  } finally {
    process.stderr.write = previous
  }
}

const apply = (home: Home, batchFile: string) =>
  lensApply({ batchFile, vaultDir: home.vault, stateDir: home.state })

/** Absolute batch input path. */
const inPath = (home: Home): string => path.join(home.state, "lens", OWNER, `${REPO}-1.in.json`)

/** The out file next to {@link inPath}. */
const outPath = (home: Home): string => path.join(home.state, "lens", OWNER, `${REPO}-1.out.json`)

/** Pretty JSON with a trailing newline. */
const pretty = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

/** A readable failure for an unexpected throw. */
const shown = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)

/** Stops a test when a batch that must exist was not written. */
const stop = (message: string): never => {
  throw new Error(message)
}
