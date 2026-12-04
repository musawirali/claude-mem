import { describe, expect, test } from "bun:test"
import path from "node:path"
import { lensApply, lensPrepare } from "../../src/lens/index.ts"
import { attemptsPath, harvestFile, lensDir, pendingPath } from "../../src/lens/paths.ts"
import { batchFileBytes } from "../../src/lens/prepare/pack-batches.ts"
import type { PreparedPr } from "../../src/lens/prepare/prepared-pr.ts"
import type { BatchPr } from "../../src/lens/model/batch-input.ts"
import { BatchInput } from "../../src/lens/model/batch-input.ts"
import { Schema } from "effect"
import { digest, makeHome, readText, removeHome, writeJson, writeText, type Home } from "./support/home.ts"
import { cutOversized, oversizedBody, prepareChanged, writeHarvest, OWNER, PROJECT, REPO } from "./support/sample.ts"
import { isInvalid, runFail, runLens } from "./support/run.ts"

describe("prepare", () => {
  test("builds a PR entry from the harvest file and the brief", async () => {
    const home = await makeHome()
    const logged: string[] = []
    const previous = process.stderr.write
    process.stderr.write = (chunk: string | Uint8Array): boolean => {
      logged.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
      return true
    }
    try {
      await writeJson(harvestFile(home.state, PROJECT, 10), harvestBody())
      await writeText(briefPath(home), briefText())
      const prepared = await prepareChanged(home, [`${OWNER}/${REPO}#10`])
      expect(prepared.batches).toHaveLength(1)
      const batch = prepared.batches[0]
      expect(batch?.repo).toBe(PROJECT)
      expect(batch?.out.endsWith(`${REPO}-1.out.json`)).toBe(true)
      const decoded = Schema.decodeUnknownSync(BatchInput)(JSON.parse(await readText(batch?.in ?? "")))
      const pr = decoded.prs[0]
      expect(pr?.lastActivity).toBe("2026-12-01")
      expect(pr?.verdicts).toEqual([{ date: "2026-12-01", state: "CHANGES_REQUESTED", body: cutOversized() }])
      expect(pr?.threads[0]).toEqual({
        path: "src/lock.ts",
        line: 0,
        status: "outdated",
        comments: [
          { who: "me", date: "2026-12-01", body: cutOversized() },
          { who: "author", date: "2026-12-01", body: "done" },
        ],
      })
      expect(pr?.threads[1]?.line).toBe(0)
      expect(pr?.threads[1]?.status).toBe("open")
      expect(pr?.myComments).toEqual([{ date: "2026-11-30", body: cutOversized() }])
      expect(pr?.briefs).toEqual([{
        date: "2026-12-01",
        points: [
          { tag: "wrong", text: "the lock is backwards" },
          { tag: "feedback", text: cutOversized() },
        ],
      }])
      expect(pr?.posted).toEqual([{
        date: "2026-12-01",
        origin: "mine",
        path: "src/lock.ts",
        line: 4,
        text: "hold the lock",
      }])
      expect(logged.join("")).toContain("bad post line in ")
      expect(logged.join("")).toContain("- [post] broken")
      expect(logged.join("").includes("not posted")).toBe(false)
      expect(await readText(pendingPath(home.state))).toBe(`${OWNER}/${REPO}#10\n`)
    } finally {
      process.stderr.write = previous
      await removeHome(home)
    }
  })

  test("skips a PR whose hash is already processed and drops it from pending", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2026-12-01")
      const first = await prepareChanged(home, [`${OWNER}/${REPO}#10`])
      const batch = first.batches[0] ?? fail("no batch")
      await writeText(batch.out, `${JSON.stringify(validOut(10, "2026-12-01"), null, 2)}\n`)
      await runLens(lensApply({
        batchFile: batch.in,
        vaultDir: home.vault,
        stateDir: home.state,
      }))
      const second = await prepareChanged(home, [`${OWNER}/${REPO}#10`])
      expect(second.batches).toEqual([])
      expect(await readText(pendingPath(home.state))).toBe("")
      await writeText(briefPath(home), "## Brief 2026-12-01\n- [wrong] a new point\n")
      const third = await prepareChanged(home, [`${OWNER}/${REPO}#10`])
      expect(third.batches).toHaveLength(1)
    } finally {
      await removeHome(home)
    }
  })

  test("retries a leftover in file instead of skipping it, and dedupes lines", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2026-12-01")
      const lines = [`${OWNER}/${REPO}#10`, `${OWNER}/${REPO}#10`]
      const first = await prepareChanged(home, lines)
      expect(first.batches).toHaveLength(1)
      const second = await prepareChanged(home, lines)
      expect(second.batches).toHaveLength(1)
      expect(second.batches[0]?.in.endsWith(`${REPO}-1.in.json`)).toBe(true)
      const names = await listLens(home)
      expect(names.filter((name) => name.endsWith(".in.json"))).toEqual([`${REPO}-1.in.json`])
      expect(await readText(pendingPath(home.state))).toBe(`${OWNER}/${REPO}#10\n`)
    } finally {
      await removeHome(home)
    }
  })

  test("batches oldest first, by count and by bytes, one repo at a time", async () => {
    const home = await makeHome()
    try {
      for (const day of [5, 1, 3, 2, 4]) {
        await writeHarvest(home, REPO, day, `2026-11-0${day}`)
      }
      await writeHarvest(home, "acme-web", 8, "2026-11-01")
      const prepared = await prepareChanged(home, [
        `${OWNER}/acme-web#8`,
        `${OWNER}/${REPO}#5`,
        `${OWNER}/${REPO}#1`,
        `${OWNER}/${REPO}#3`,
        `${OWNER}/${REPO}#2`,
        `${OWNER}/${REPO}#4`,
      ], 2)
      const repoBatches = prepared.batches.filter((batch) => batch.repo === PROJECT)
      expect(prepared.batches.map((batch) => batch.repo)).toEqual([`${OWNER}/acme-web`, PROJECT])
      expect(prepared.batches[0]?.in.endsWith("acme-web-1.in.json")).toBe(true)
      expect(repoBatches).toHaveLength(1)
      const decoded = Schema.decodeUnknownSync(BatchInput)(JSON.parse(await readText(repoBatches[0]?.in ?? "")))
      expect(decoded.prs.map((pr) => pr.pr)).toEqual([1, 2])
      const pending = await readText(pendingPath(home.state))
      expect(pending).toContain(`${OWNER}/${REPO}#5`)
      expect(pending).toContain(`${OWNER}/acme-web#8`)
    } finally {
      await removeHome(home)
    }
  })

  test("puts a PR that exceeds the byte budget in a batch of its own", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 1, "2026-11-01")
      await writeHarvest(home, REPO, 2, "2026-11-02")
      const prepared = await prepareChanged(home, [`${OWNER}/${REPO}#2`, `${OWNER}/${REPO}#1`], 40, 1)
      expect(prepared.batches).toHaveLength(1)
      const first = Schema.decodeUnknownSync(BatchInput)(JSON.parse(await readText(prepared.batches[0]?.in ?? "")))
      expect(first.prs.map((pr) => pr.pr)).toEqual([1])
      const pending = await readText(pendingPath(home.state))
      expect(pending).toContain(`${OWNER}/${REPO}#1`)
      expect(pending).toContain(`${OWNER}/${REPO}#2`)
    } finally {
      await removeHome(home)
    }
  })

  test("rejects a bad changed line and a missing harvest file without writing a batch", async () => {
    const home = await makeHome()
    try {
      const changed = path.join(home.root, "changed.txt")
      await writeText(changed, "not a pr\n")
      const bad = await runFail(lensPrepare({
        changedFile: changed,
        vaultDir: home.vault,
        stateDir: home.state,
        batchSize: 40,
        batchBytes: 150000,
        dropAfter: 4,
      }))
      expect(isInvalid(bad)).toBe(true)
      expect(await digest(home.state)).toBe("")
      await writeText(changed, `${OWNER}/${REPO}#10\n`)
      const missing = await runFail(lensPrepare({
        changedFile: changed,
        vaultDir: home.vault,
        stateDir: home.state,
        batchSize: 40,
        batchBytes: 150000,
        dropAfter: 4,
      }))
      expect(isInvalid(missing)).toBe(true)
      expect(await digest(home.state)).toBe("")
    } finally {
      await removeHome(home)
    }
  })

  test("returns an orphan batch PR to pending when the changed file is empty", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2026-12-01")
      await writeText(path.join(lensDir(home.state), OWNER, `${REPO}-1.in.json`), orphanIn())
      const prepared = await prepareChanged(home, [])
      expect(prepared.batches).toHaveLength(1)
      expect(await readText(pendingPath(home.state))).toBe(`${OWNER}/${REPO}#10\n`)
      expect((await listLens(home)).filter((name) => name.endsWith(".in.json"))).toEqual([`${REPO}-1.in.json`])
    } finally {
      await removeHome(home)
    }
  })

  test("skips an unreadable leftover and still prepares the changed PR", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2026-12-01")
      await writeText(path.join(lensDir(home.state), OWNER, "garbage.in.json"), "not json")
      const logged = await capture(() => prepareChanged(home, [`${OWNER}/${REPO}#10`]))
      expect(logged.value.batches).toHaveLength(1)
      expect(logged.stderr).toContain("ERROR unreadable leftover")
      expect((await listLens(home)).includes("garbage.in.json")).toBe(false)
    } finally {
      await removeHome(home)
    }
  })

  test("rejects a repo of .. before writing outside 20-Projects", async () => {
    const home = await makeHome()
    try {
      const changed = path.join(home.root, "changed.txt")
      await writeText(changed, `${OWNER}/..#1\n`)
      const error = await runFail(lensPrepare({
        changedFile: changed,
        vaultDir: home.vault,
        stateDir: home.state,
        batchSize: 40,
        batchBytes: 150000,
        dropAfter: 4,
      }))
      expect(isInvalid(error)).toBe(true)
      expect(await digest(home.vault)).toBe("")
      expect(await digest(home.state)).toBe("")
    } finally {
      await removeHome(home)
    }
  })

  test("closes the one batch on UTF-8 bytes and leaves the rest pending", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 1, "2026-11-01", "a")
      await writeHarvest(home, REPO, 2, "2026-11-02", "\u00e9".repeat(2000))
      await writeHarvest(home, REPO, 3, "2026-11-03", "b")
      const wide = await prepareChanged(home, lines(1, 2, 3))
      const decoded = Schema.decodeUnknownSync(BatchInput)(JSON.parse(await readText(wide.batches[0]?.in ?? "")))
      const two = batchFileBytes(PROJECT, decoded.lens, decoded.prs.filter((pr) => pr.pr !== 3).map(wrap))
      const prepared = await prepareChanged(home, lines(1, 2, 3), 40, two)
      const batch = Schema.decodeUnknownSync(BatchInput)(JSON.parse(await readText(prepared.batches[0]?.in ?? "")))
      expect(prepared.batches).toHaveLength(1)
      expect(batch.prs.map((pr) => pr.pr)).toEqual([1, 2])
      const text = await readText(prepared.batches[0]?.in ?? "")
      expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(two)
      expect(new TextEncoder().encode(text).byteLength).toBeGreaterThan(text.length)
      expect(await readText(pendingPath(home.state))).toContain(`${OWNER}/${REPO}#3`)
    } finally {
      await removeHome(home)
    }
  })

  test("builds the next round from the lens the previous apply wrote", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 1, "2026-11-01")
      await writeHarvest(home, REPO, 2, "2026-11-02")
      const first = await prepareChanged(home, lines(1, 2), 1)
      const batch = first.batches[0] ?? fail("no batch")
      const decoded = Schema.decodeUnknownSync(BatchInput)(JSON.parse(await readText(batch.in)))
      expect(decoded.prs.map((pr) => pr.pr)).toEqual([1])
      expect(decoded.lens.rules).toEqual([])
      await writeText(batch.out, pretty(validOut(1, "2026-11-01")))
      await runLens(lensApply({ batchFile: batch.in, vaultDir: home.vault, stateDir: home.state }))
      const second = await prepareChanged(home, lines(1, 2), 1)
      const next = Schema.decodeUnknownSync(BatchInput)(JSON.parse(await readText(second.batches[0]?.in ?? "")))
      expect(next.prs.map((pr) => pr.pr)).toEqual([2])
      expect(next.lens.rules.map((rule) => rule.id)).toEqual(["r-1"])
    } finally {
      await removeHome(home)
    }
  })

  test("drops a PR after repeated rejections and batches a poisoned PR alone", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 2, "2026-11-02")
      const first = await prepareChanged(home, lines(2))
      const batch = first.batches[0] ?? fail("no batch")
      await runFail(lensApply({ batchFile: batch.in, vaultDir: home.vault, stateDir: home.state }))
      await runFail(lensApply({ batchFile: batch.in, vaultDir: home.vault, stateDir: home.state }))
      await writeHarvest(home, REPO, 1, "2026-11-01")
      const alone = await prepareChanged(home, lines(1, 2), 40, 150000, 4)
      const decoded = Schema.decodeUnknownSync(BatchInput)(JSON.parse(await readText(alone.batches[0]?.in ?? "")))
      expect(decoded.prs.map((pr) => pr.pr)).toEqual([1])
      expect(await readText(pendingPath(home.state))).toContain(`${OWNER}/${REPO}#2`)
      await runFail(lensApply({ batchFile: alone.batches[0]?.in ?? "", vaultDir: home.vault, stateDir: home.state }))
      await runFail(lensApply({ batchFile: alone.batches[0]?.in ?? "", vaultDir: home.vault, stateDir: home.state }))
      const logged = await capture(() => prepareChanged(home, lines(1), 40, 150000, 2))
      expect(logged.value.batches).toEqual([])
      expect(logged.stderr).toContain(`ERROR drop ${OWNER}/${REPO}#1`)
      expect(await readText(pendingPath(home.state))).toBe("")
      expect(countOf(JSON.parse(await readText(attemptsPath(home.state))), `${PROJECT}#2`)).toBe(2)
    } finally {
      await removeHome(home)
    }
  })

  test("resets a rejection count when the PR hash changes", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 1, "2026-11-01", "first")
      const first = await prepareChanged(home, lines(1), 40, 150000, 2)
      const batch = first.batches[0] ?? fail("no batch")
      await runFail(lensApply({ batchFile: batch.in, vaultDir: home.vault, stateDir: home.state }))
      await runFail(lensApply({ batchFile: batch.in, vaultDir: home.vault, stateDir: home.state }))
      await writeHarvest(home, REPO, 1, "2026-11-01", "changed body")
      const again = await prepareChanged(home, lines(1), 40, 150000, 2)
      expect(again.batches).toHaveLength(1)
    } finally {
      await removeHome(home)
    }
  })

  test("treats a corrupt attempts file as empty and overwrites it on the next write", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2026-12-01")
      await writeText(attemptsPath(home.state), "not json")
      const broken = await capture(() => prepareChanged(home, [`${OWNER}/${REPO}#10`]))
      expect(broken.value.batches).toHaveLength(1)
      expect(broken.stderr).toContain("ERROR unreadable")
      expect(broken.stderr).toContain("attempts.json")
      expect(await readText(attemptsPath(home.state))).toBe("not json")
      const batch = broken.value.batches[0] ?? fail("no batch")
      await runFail(lensApply({ batchFile: batch.in, vaultDir: home.vault, stateDir: home.state }))
      expect(countOf(JSON.parse(await readText(attemptsPath(home.state))), `${PROJECT}#10`)).toBe(1)
      await writeText(attemptsPath(home.state), `{"${REPO}#10":{"hash":"abc","count":"nope"}}\n`)
      const decoded = await capture(() => prepareChanged(home, [`${OWNER}/${REPO}#10`]))
      expect(decoded.value.batches).toHaveLength(1)
      expect(decoded.stderr).toContain("ERROR unreadable")
      expect(decoded.stderr).toContain("attempts.json")
    } finally {
      await removeHome(home)
    }
  })

  test("keeps valid pending lines, logs each bad line, and rewrites the file without them", async () => {
    const home = await makeHome()
    try {
      await writeHarvest(home, REPO, 10, "2026-12-01")
      await writeHarvest(home, REPO, 11, "2026-12-02")
      await writeText(pendingPath(home.state), `nope\n${OWNER}/${REPO}#11\nalso bad\n`)
      const logged = await capture(() => prepareChanged(home, [`${OWNER}/${REPO}#10`]))
      expect(logged.value.batches).toHaveLength(1)
      const text = await readText(logged.value.batches[0]?.in ?? "")
      const decoded = Schema.decodeUnknownSync(BatchInput)(JSON.parse(text))
      expect(decoded.prs.map((pr) => pr.pr)).toEqual([10, 11])
      expect(logged.stderr.match(/ERROR bad pending line/g)?.length).toBe(2)
      const pending = await readText(pendingPath(home.state))
      expect(pending.includes("nope")).toBe(false)
      expect(pending.includes("also bad")).toBe(false)
      expect(pending).toContain(`${OWNER}/${REPO}#10`)
      expect(pending).toContain(`${OWNER}/${REPO}#11`)
    } finally {
      await removeHome(home)
    }
  })
})

/** Changed-file lines for these PR numbers. */
const lines = (...prs: readonly number[]): string[] =>
  prs.map((pr) => `${OWNER}/${REPO}#${pr}`)

/** A prepared PR wrapper so the byte counter can measure decoded entries. */
const wrap = (entry: BatchPr): PreparedPr => ({
  ref: { owner: OWNER, repo: REPO, number: entry.pr, line: `${OWNER}/${REPO}#${entry.pr}` },
  entry,
  hash: "h",
})

/** Pretty JSON with a trailing newline, matching the files apply reads. */
const pretty = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

/** The rejection count stored for one PR, when the attempts file has that shape. */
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

/** Collects stderr while `run` executes. The lens logs the drop and leftover lines there. */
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

/** A harvested PR with both flags set, a null line, and an author who is not me. */
const harvestBody = (): unknown => ({
  owner: OWNER,
  repo: REPO,
  number: 10,
  title: "Add a lock",
  url: "https://example.test/pr/10",
  myLastActivity: "2026-12-01T18:00:00.000Z",
  reviews: [
    { author: "me", state: "CHANGES_REQUESTED", submittedAt: "2026-12-01T18:00:00.000Z", body: oversizedBody() },
    { author: "reviewer-1", state: "COMMENTED", submittedAt: "2026-12-01T19:00:00.000Z", body: "not mine" },
  ],
  threads: [
    {
      path: "src/lock.ts",
      line: null,
      isResolved: true,
      isOutdated: true,
      comments: [
        { who: "me", createdAt: "2026-12-01T18:00:00.000Z", body: oversizedBody() },
        { who: "author", createdAt: "2026-12-01T18:10:00.000Z", body: "done" },
      ],
    },
    {
      path: "src/other.ts",
      line: -3,
      isResolved: false,
      isOutdated: false,
      comments: [{ who: "reviewer-1", createdAt: "2026-11-30T00:00:00.000Z", body: "nit" }],
    },
  ],
  issueComments: [
    { who: "me", createdAt: "2026-11-30T10:00:00.000Z", body: oversizedBody() },
    { who: "author", createdAt: "2026-11-30T11:00:00.000Z", body: "ack" },
  ],
})

/** Brief text with an impossible date, a nested heading, and a point outside the section. */
const briefText = (): string => [
  "- [wrong] before",
  "## Brief 2026-02-31",
  "- [wrong] impossible",
  "## Brief 2026-12-01",
  "- [wrong] the lock is backwards",
  "### Nested",
  `- [feedback] ${oversizedBody()}`,
  "## Notes",
  "- [wrong] after",
  "## Review 2026-02-31 impossible",
  "- [post] `src/lock.ts:1` (mine): impossible date",
  "- [posted] https://github.com/example-org/example-repo/pull/10#pullrequestreview-9",
  "## Review 2026-11-01",
  "- [post] not posted",
  "## Review 2026-12-01 request-changes",
  "- [summary] hold the lock",
  "- [post] `src/lock.ts:4` (mine): hold the lock",
  "- [post] broken",
  "- [posted] https://github.com/example-org/example-repo/pull/10#pullrequestreview-1",
  "",
].join("\n")

/** Absolute brief path for PR 10. */
const briefPath = (home: Home): string =>
  path.join(home.vault, "20-Projects", OWNER, REPO, "reviews", `${OWNER}--${REPO}-pr-10-brief.md`)

/** A batch input left on disk with no matching changed line. */
const orphanIn = (): string => `${JSON.stringify({
  repo: PROJECT,
  lens: { rules: [], decisions: [], tuning: [] },
  prs: [{
    pr: 10,
    title: "PR 10",
    lastActivity: "2026-12-01",
    verdicts: [],
    threads: [],
    myComments: [],
    briefs: [],
    posted: [],
  }],
}, null, 2)}\n`

/** A classifier file that creates one organic rule. */
const validOut = (pr: number, date: string): unknown => ({
  repo: PROJECT,
  prs: [{
    pr,
    date,
    items: [{ type: "rule", newKey: "n1", statement: "Check transactions.", outcome: "held", source: "organic" }],
  }],
  rewords: [],
  merges: [],
})

/** File names currently in the lens state directory. */
const listLens = async (home: Home): Promise<string[]> => {
  const { readdir } = await import("node:fs/promises")
  return readdir(path.join(lensDir(home.state), OWNER))
}

/** Stops a test when a batch that must exist was not written. */
const fail = (message: string): never => {
  throw new Error(message)
}
