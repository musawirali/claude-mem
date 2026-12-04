import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { cleanupDiffs } from "../../src/brief/cleanup-diffs.ts"
import { recoverLeftovers } from "../../src/lens/prepare/leftovers.ts"
import { lensApply } from "../../src/lens/apply/apply.ts"
import { readHarvestDocs } from "../../src/state/read-harvest.ts"
import { clearLensState } from "../../src/state/clear-lens.ts"
import { isInvalid, runFail, runLens } from "../lens/support/run.ts"

const PROJECT = "acme/shop"

/**
 * A batch input and classifier output that `lens apply` accepts and then deletes.
 */
function batchPair(): { readonly input: string; readonly output: string } {
  const input = {
    repo: PROJECT,
    lens: { rules: [], decisions: [], tuning: [] },
    prs: [{
      pr: 1,
      title: "PR 1",
      lastActivity: "2026-12-01",
      verdicts: [],
      threads: [],
      myComments: [],
      briefs: [],
      posted: [],
    }],
  }
  const output = {
    repo: PROJECT,
    prs: [{
      pr: 1,
      date: "2026-12-01",
      items: [{ type: "rule", newKey: "n1", statement: "Check transactions.", outcome: "held", source: "organic" }],
    }],
    rewords: [],
    merges: [],
  }
  return { input: `${JSON.stringify(input)}\n`, output: `${JSON.stringify(output)}\n` }
}

describe("state deletes stay inside the state directory", () => {
  test("a symlinked owner directory cannot delete or publish files outside state", async () => {
    const root = mkdtempSync(join(tmpdir(), "state-symlink-"))
    const state = join(root, "state")
    const vault = join(root, "vault")
    const outside = join(root, "outside")
    const pair = batchPair()
    try {
      mkdirSync(join(state, "lens"), { recursive: true })
      mkdirSync(join(state, "briefs"), { recursive: true })
      mkdirSync(join(state, "harvest"), { recursive: true })
      mkdirSync(outside, { recursive: true })
      mkdirSync(vault, { recursive: true })
      writeFileSync(join(outside, "shop-1.in.json"), pair.input)
      writeFileSync(join(outside, "shop-1.out.json"), pair.output)
      const diff = join(outside, "shop-1-abc1234.diff")
      writeFileSync(diff, "diff")
      utimesSync(diff, new Date("2020-01-01T00:00:00Z"), new Date("2020-01-01T00:00:00Z"))
      writeFileSync(join(outside, "shop-1.json"), `${JSON.stringify({
        owner: "acme",
        repo: "shop",
        number: 1,
        title: "t",
        myLastActivity: "2026-01-01T00:00:00Z",
        reviews: [],
        threads: [],
        issueComments: [],
      })}\n`)
      const secret = join(outside, "secret.in.json")
      writeFileSync(secret, "keep")
      symlinkSync(outside, join(state, "lens", "acme"))
      symlinkSync(outside, join(state, "briefs", "acme"))
      symlinkSync(outside, join(state, "harvest", "acme"))
      const realOwner = join(state, "lens", "ok")
      mkdirSync(realOwner)
      const realBatch = join(realOwner, "shop-8.in.json")
      writeFileSync(realBatch, "{}\n")
      const linkedBatch = join(realOwner, "shop-9.in.json")
      symlinkSync(secret, linkedBatch)

      const docs = await Effect.runPromise(readHarvestDocs(state).pipe(Effect.provide(nodeServices)))
      expect(docs).toEqual([])
      const applied = await runFail(lensApply({ batchFile: join(state, "lens", "acme", "shop-1.in.json"), vaultDir: vault, stateDir: state }))
      expect(isInvalid(applied)).toBe(true)
      await Effect.runPromise(cleanupDiffs(state, Date.parse("2026-12-04T00:00:00Z")).pipe(Effect.provide(nodeServices)))
      await runLens(recoverLeftovers(state, []))
      await Effect.runPromise(clearLensState(state).pipe(Effect.provide(nodeServices)))

      expect(readFileSync(join(outside, "shop-1.in.json"), "utf8")).toBe(pair.input)
      expect(readFileSync(join(outside, "shop-1.out.json"), "utf8")).toBe(pair.output)
      expect(readFileSync(diff, "utf8")).toBe("diff")
      expect(readFileSync(secret, "utf8")).toBe("keep")
      expect(existsSync(linkedBatch)).toBe(true)
      expect(existsSync(realBatch)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
