import { describe, expect, test } from "bun:test"
import { DEFAULT_LENS_BATCH, DEFAULT_LENS_BATCH_BYTES, DEFAULT_LENS_DROP_AFTER } from "../../src/constants.ts"
import { prettyJson } from "../../src/lens/canonical-json.ts"
import { batchFileBytes, packBatches } from "../../src/lens/prepare/pack-batches.ts"
import {
  ALONE_AFTER_ATTEMPTS,
  BODY_MAX_CHARS,
  DEFAULT_BATCH_BYTES,
  DEFAULT_BATCH_SIZE,
  DEFAULT_DROP_AFTER,
  DECAY_BASE,
  EXIT_INVALID_INPUT,
  EXIT_WRITE_FAILURE,
  OUT_MAX_BYTES,
  STATEMENT_MAX_CHARS,
} from "../../src/lens/constants.ts"
import type { BatchLens } from "../../src/lens/model/batch-input.ts"
import type { PreparedPr } from "../../src/lens/prepare/prepared-pr.ts"

const LENS: BatchLens = { rules: [], decisions: [], tuning: [] }

/** One prepared PR. Equal dates make the lower number sort first. */
const prepared = (pr: number): PreparedPr => ({
  ref: { owner: "example-org", repo: "example-repo", number: pr, line: `example-org/example-repo#${pr}` },
  entry: {
    pr,
    title: `PR ${pr}`,
    lastActivity: "2026-12-01",
    verdicts: [],
    threads: [],
    myComments: [],
    briefs: [],
    posted: [],
  },
  hash: "h",
})

/** PR numbers in each packed batch. */
const numbers = (groups: readonly (readonly PreparedPr[])[]): number[][] =>
  groups.map((group) => group.map((item) => item.entry.pr))

describe("batch limits", () => {
  test("uses the contract defaults of 40 PRs and 150000 bytes", () => {
    expect(DEFAULT_BATCH_SIZE).toBe(DEFAULT_LENS_BATCH)
    expect(DEFAULT_BATCH_BYTES).toBe(DEFAULT_LENS_BATCH_BYTES)
    expect(DEFAULT_DROP_AFTER).toBe(DEFAULT_LENS_DROP_AFTER)
    expect(DEFAULT_LENS_BATCH).toBe(40)
    expect(DEFAULT_LENS_BATCH_BYTES).toBe(150000)
    expect(DEFAULT_LENS_DROP_AFTER).toBe(4)
    expect(ALONE_AFTER_ATTEMPTS).toBe(2)
    expect(BODY_MAX_CHARS).toBe(8000)
    expect(DECAY_BASE).toBe(0.5)
    expect(EXIT_INVALID_INPUT).toBe(2)
    expect(EXIT_WRITE_FAILURE).toBe(5)
    expect(OUT_MAX_BYTES).toBe(1048576)
    expect(STATEMENT_MAX_CHARS).toBe(500)
  })

  test("closes on the serialized byte size before the PR count", () => {
    const items = [prepared(2), prepared(1), prepared(3)]
    const two = batchFileBytes("example-repo", LENS, [prepared(1), prepared(2)])
    const three = batchFileBytes("example-repo", LENS, [prepared(1), prepared(2), prepared(3)])
    expect(three).toBeGreaterThan(two)
    const groups = packBatches(items, "example-repo", LENS, 40, two)
    expect(numbers(groups)).toEqual([[1, 2], [3]])
    expect(batchFileBytes("example-repo", LENS, groups[0] ?? [])).toBeLessThanOrEqual(two)
  })

  test("closes on the PR count when the byte budget still has room", () => {
    const items = [prepared(1), prepared(2), prepared(3)]
    const groups = packBatches(items, "example-repo", LENS, 2, DEFAULT_BATCH_BYTES)
    expect(numbers(groups)).toEqual([[1, 2], [3]])
  })

  test("lets one PR that is already over the byte cap stand alone", () => {
    const items = [prepared(1), prepared(2)]
    const one = batchFileBytes("example-repo", LENS, [prepared(1)])
    const groups = packBatches(items, "example-repo", LENS, 40, one - 1)
    expect(numbers(groups)).toEqual([[1], [2]])
    expect(batchFileBytes("example-repo", LENS, groups[0] ?? [])).toBeGreaterThan(one - 1)
  })

  test("counts UTF-8 bytes, so a multi-byte body closes the batch before a char count would", () => {
    const body = "\u00e9".repeat(80)
    const first = withBody(1, "a")
    const second = withBody(2, body)
    const text = prettyJson({
      repo: "example-repo",
      lens: LENS,
      prs: [first.entry, second.entry],
    })
    const bytes = new TextEncoder().encode(text).byteLength
    expect(bytes).toBeGreaterThan(text.length)
    expect(batchFileBytes("example-repo", LENS, [first, second])).toBe(bytes)
    expect(numbers(packBatches([second, first], "example-repo", LENS, 40, text.length))).toEqual([[1], [2]])
  })

  test("packs small, huge, small as three batches when the huge PR does not fit between the small ones", () => {
    const small = withBody(1, "a")
    const huge = withBody(2, "\u00e9".repeat(4000))
    const tail = withBody(3, "b")
    const cap = batchFileBytes("example-repo", LENS, [small, tail])
    expect(batchFileBytes("example-repo", LENS, [small, huge])).toBeGreaterThan(cap)
    expect(batchFileBytes("example-repo", LENS, [huge])).toBeGreaterThan(cap)
    expect(numbers(packBatches([tail, huge, small], "example-repo", LENS, 40, cap))).toEqual([[1], [2], [3]])
  })

  test("stops before a PR that must be alone, and lets an oldest alone PR be its own batch", () => {
    const items = [prepared(1), prepared(2), prepared(3)]
    expect(numbers(packBatches(items, "example-repo", LENS, 40, DEFAULT_BATCH_BYTES, new Set([2])))).toEqual([[1], [2], [3]])
    expect(numbers(packBatches(items, "example-repo", LENS, 40, DEFAULT_BATCH_BYTES, new Set([1])))).toEqual([[1], [2, 3]])
  })
})

/** A prepared PR whose only verdict body is `body`. Dates increase with the PR number. */
const withBody = (pr: number, body: string): PreparedPr => ({
  ...prepared(pr),
  entry: {
    ...prepared(pr).entry,
    lastActivity: `2026-11-0${pr}`,
    verdicts: [{ date: `2026-11-0${pr}`, state: "COMMENTED", body }],
  },
})
