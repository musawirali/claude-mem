import { describe, expect, test } from "bun:test"
import { parseBrief } from "../../src/lens/brief/parse-brief.ts"
import { parsePosted } from "../../src/lens/brief/parse-posted.ts"
import { cutBody } from "../../src/lens/cut-body.ts"
import { hashPrepared } from "../../src/lens/hash.ts"
import { buildPrEntry } from "../../src/lens/prepare/build-pr-entry.ts"
import { BODY_CUT_SUFFIX, BODY_MAX_CHARS } from "../../src/lens/constants.ts"
import type { HarvestedPr } from "../../src/lens/model/harvested-pr.ts"
import type { PostedComment } from "../../src/lens/model/batch-input.ts"

describe("brief parser", () => {
  test("keeps only point lines under a real brief heading", () => {
    const markdown = [
      "- [wrong] before any heading",
      "## Notes",
      "- [wrong] under notes",
      "## Brief 2026-12-01",
      "intro",
      "- [wrong] `file.ts:42`: the lock is backwards",
      "  - [wrong] indented, ignored",
      "- [nope] bad tag",
      "- [unsure] is the cache shared?",
      "### Nested heading",
      "- [right] the migration matches the code",
      "- [skim] pnpm-lock.yaml",
      "- [feedback] noise: style nits",
      "## Other",
      "- [wrong] after the section",
      "## Brief 2026-11-02",
      "- [feedback] missed: indexes",
      "",
    ].join("\n")
    expect(parseBrief(markdown)).toEqual([
      {
        date: "2026-12-01",
        points: [
          { tag: "wrong", text: "`file.ts:42`: the lock is backwards" },
          { tag: "unsure", text: "is the cache shared?" },
          { tag: "right", text: "the migration matches the code" },
          { tag: "skim", text: "pnpm-lock.yaml" },
          { tag: "feedback", text: "noise: style nits" },
        ],
      },
      {
        date: "2026-11-02",
        points: [{ tag: "feedback", text: "missed: indexes" }],
      },
    ])
  })

  test("strips a trailing carriage return and ignores a heading that is not a date", () => {
    const markdown = "## Brief 2026-12-01\r\n- [wrong] one\r\n## Brief not-a-date\r\n- [wrong] two\r\n"
    expect(parseBrief(markdown)).toEqual([
      { date: "2026-12-01", points: [{ tag: "wrong", text: "one" }] },
    ])
  })

  test("returns nothing when the file has no brief heading", () => {
    expect(parseBrief("# title\n- [wrong] orphan\n")).toEqual([])
  })

  test("keeps brief points and ignores a review section in the same file", () => {
    const markdown = [
      "## Brief 2026-12-01",
      "- [wrong] the lock is backwards",
      "## Review 2026-12-01",
      "- [post] `src/lock.ts:4` (mine): hold the lock",
      "- [posted] https://github.com/example-org/example-repo/pull/10#pullrequestreview-1",
    ].join("\n")
    expect(parseBrief(markdown)).toEqual([
      { date: "2026-12-01", points: [{ tag: "wrong", text: "the lock is backwards" }] },
    ])
    expect(parsePosted(markdown).comments).toEqual([
      { date: "2026-12-01", origin: "mine", path: "src/lock.ts", line: 4, text: "hold the lock" },
    ])
  })
})

describe("posted reviews", () => {
  test("parses a posted section, including a heading with trailing text", () => {
    const markdown = [
      "## Review 2026-12-01 request-changes",
      "- [summary] hold the lock",
      "- [post] `src/lock.ts:4` (brief): hold the lock",
      "- [post] `src/lock.ts:8` (edited): name the order",
      "- [post] `path/other.ts:9` (mine): added this",
      "- [posted] https://github.com/example-org/example-repo/pull/10#pullrequestreview-1",
    ].join("\n")
    expect(parsePosted(markdown)).toEqual({
      comments: [
        { date: "2026-12-01", origin: "brief", path: "src/lock.ts", line: 4, text: "hold the lock" },
        { date: "2026-12-01", origin: "edited", path: "src/lock.ts", line: 8, text: "name the order" },
        { date: "2026-12-01", origin: "mine", path: "path/other.ts", line: 9, text: "added this" },
      ],
      skipped: [],
    })
  })

  test("ignores a review section that was never posted", () => {
    const markdown = [
      "## Review 2026-12-01",
      "- [post] `src/lock.ts:4` (mine): hold the lock",
      "- [post] broken",
    ].join("\n")
    expect(parsePosted(markdown)).toEqual({ comments: [], skipped: [] })
  })

  test("stops the path at the first closing backtick and skips blank text", () => {
    const markdown = [
      "## Review 2026-12-01",
      "- [post] `src/a.ts:10` (brief): see `src/b.ts:20` (edited): details",
      "- [post] `src/a.ts:11` (mine):   ",
      "- [post] `src/a.ts:12` (edited):  hold the lock  ",
      "- [posted] https://github.com/example-org/example-repo/pull/10#pullrequestreview-1",
    ].join("\n")
    expect(parsePosted(markdown)).toEqual({
      comments: [
        {
          date: "2026-12-01",
          origin: "brief",
          path: "src/a.ts",
          line: 10,
          text: "see `src/b.ts:20` (edited): details",
        },
        { date: "2026-12-01", origin: "edited", path: "src/a.ts", line: 12, text: "hold the lock" },
      ],
      skipped: ["- [post] `src/a.ts:11` (mine):   "],
    })
  })

  test("skips a malformed post line and keeps the well-formed ones", () => {
    const markdown = [
      "## Review 2026-12-01\r",
      "- [post] `src/lock.ts:0` (mine): zero\r",
      "- [post] `src/lock.ts:4` (mine): hold the lock\r",
      "- [post] broken\r",
      "- [posted] https://github.com/example-org/example-repo/pull/10#pullrequestreview-1\r",
    ].join("\n")
    expect(parsePosted(markdown)).toEqual({
      comments: [
        { date: "2026-12-01", origin: "mine", path: "src/lock.ts", line: 4, text: "hold the lock" },
      ],
      skipped: ["- [post] `src/lock.ts:0` (mine): zero", "- [post] broken"],
    })
  })
})

describe("posted entry", () => {
  test("puts posted comments on the entry, cuts the text, and changes the hash", () => {
    const empty = built([])
    const once = built([posted("hold the lock")])
    const changed = built([posted("name the order")])
    const long = "p".repeat(BODY_MAX_CHARS + 1)
    const cut = built([posted(long)])
    expect(empty.posted).toEqual([])
    expect(once.posted).toEqual([posted("hold the lock")])
    expect(cut.posted[0]?.text).toBe(`${"p".repeat(BODY_MAX_CHARS)}${BODY_CUT_SUFFIX}`)
    expect(hashPrepared(once)).not.toBe(hashPrepared(changed))
    expect(hashPrepared(once)).not.toBe(hashPrepared(empty))
  })
})

/** A harvested PR with no review text. */
const harvestedPr = (): HarvestedPr => ({
  owner: "example-org",
  repo: "example-repo",
  number: 10,
  title: "PR 10",
  myLastActivity: "2026-12-01T00:00:00.000Z",
  reviews: [],
  threads: [],
  issueComments: [],
})

/** One posted comment. */
const posted = (text: string): PostedComment => ({
  date: "2026-12-01",
  origin: "mine",
  path: "src/lock.ts",
  line: 4,
  text,
})

/** The entry built from `comments`, or a thrown error when the date is bad. */
const built = (comments: readonly PostedComment[]) => {
  const result = buildPrEntry(harvestedPr(), [], comments)
  if (result._tag !== "Ok") {
    throw new Error(result.failure.field)
  }
  return result.entry
}

describe("body cut", () => {
  test("leaves a body of exactly 8000 characters untouched", () => {
    const body = "b".repeat(BODY_MAX_CHARS)
    expect(cutBody(body)).toBe(body)
  })

  test("cuts after 8000 characters and marks the cut", () => {
    const body = `${"b".repeat(BODY_MAX_CHARS)}Z`
    expect(cutBody(body)).toBe(`${"b".repeat(BODY_MAX_CHARS)}${BODY_CUT_SUFFIX}`)
    expect(cutBody(body).includes("Z")).toBe(false)
  })
})
