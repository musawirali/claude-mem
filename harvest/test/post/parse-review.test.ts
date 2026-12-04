import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { parseArgs } from "../../src/cli/parse-args.ts"
import { EXIT_BAD_ARGS } from "../../src/constants.ts"
import { exitCodeFor } from "../../src/errors/exit-code-for.ts"
import { EVENT_INVALID, EVENT_MISSING, NO_REVIEW_SECTION, POST_LINE_INVALID, REVIEW_ALREADY_POSTED, SUMMARY_REPEATED } from "../../src/post/constants.ts"
import { parseReview } from "../../src/post/parse-review.ts"
import { requireText } from "../../src/post/require-text.ts"

/**
 * The failure of an effect, or a thrown error when it succeeds.
 */
function failure<E>(effect: Effect.Effect<unknown, E>): Promise<E> {
  return Effect.runPromise(Effect.match(effect, {
    onFailure: (error) => error,
    onSuccess: () => {
      throw new Error("expected failure")
    },
  }))
}

describe("review section", () => {
  test("reads the last review section and ignores an older posted one", async () => {
    const review = await Effect.runPromise(parseReview([
      "## Review 2026-12-01",
      "- [summary] older",
      "- [post] `src/a.ts:1` (brief): stale",
      "- [posted] https://github.com/example-org/example-repo/pull/12#pullrequestreview-1",
      "## Review 2026-12-03",
      "- [summary] Looks fine",
      "- [post] `src/a.ts:2` (brief): keep the check",
      "- [post] `src/dir/name.ts:40` (edited): changed",
      "- [post] `bin.dat:1` (mine): mine",
    ].join("\n")))
    expect(review.date).toBe("2026-12-03")
    expect(review.summary).toBe("Looks fine")
    expect(review.comments.map((comment) => comment.origin)).toEqual(["brief", "edited", "mine"])
    expect(review.comments[1]).toEqual({ path: "src/dir/name.ts", line: 40, origin: "edited", text: "changed" })
  })

  test("accepts a CRLF file", async () => {
    const review = await Effect.runPromise(parseReview("## Review 2026-12-03\r\n- [summary] Fine\r\n"))
    expect(review.summary).toBe("Fine")
    expect(review.comments).toEqual([])
  })

  test("refuses a missing section, a posted section, a bad post line, and a second summary", async () => {
    const missing = await failure(parseReview("## Brief 2026-12-03\n- [wrong] `a.ts:1`: x\n"))
    expect(missing).toMatchObject({ _tag: "BadArgumentsError", message: NO_REVIEW_SECTION })
    expect(exitCodeFor(missing)).toBe(EXIT_BAD_ARGS)
    const posted = await failure(parseReview("## Review 2026-12-03\n- [posted] https://github.com/example-org/example-repo/pull/12#pullrequestreview-1\n"))
    expect(posted.message).toBe(REVIEW_ALREADY_POSTED)
    const bad = await failure(parseReview("## Review 2026-12-03\n- [post] src/a.ts:2 (brief): missing ticks\n"))
    expect(bad.message).toBe(POST_LINE_INVALID)
    const zero = await failure(parseReview("## Review 2026-12-03\n- [post] `src/a.ts:0` (brief): zero\n"))
    expect(zero.message).toBe(POST_LINE_INVALID)
    const padded = await failure(parseReview("## Review 2026-12-03\n- [post] `src/a.ts:01` (brief): padded\n"))
    expect(padded.message).toBe(POST_LINE_INVALID)
    const twice = await failure(parseReview("## Review 2026-12-03\n- [summary] one\n- [summary] two\n"))
    expect(twice.message).toBe(SUMMARY_REPEATED)
  })

  test("COMMENT and REQUEST_CHANGES with no summary and no comment are refused; APPROVE is not", async () => {
    const empty = await Effect.runPromise(parseReview("## Review 2026-12-03\n"))
    const comment = await failure(requireText("COMMENT", empty))
    const changes = await failure(requireText("REQUEST_CHANGES", empty))
    expect(comment.message).toBe("a COMMENT or REQUEST_CHANGES review needs a [summary] line")
    expect(changes.message).toBe("a COMMENT or REQUEST_CHANGES review needs a [summary] line")
    expect(exitCodeFor(comment)).toBe(EXIT_BAD_ARGS)
    await Effect.runPromise(requireText("APPROVE", empty))
  })

  test("a post path stops at the closing backtick, and whitespace is not a comment", async () => {
    const review = await Effect.runPromise(parseReview([
      "## Review 2026-12-03",
      "- [post] `src/a.ts:10` (brief): see `src/b.ts:20` (edited): details",
    ].join("\n")))
    expect(review.comments).toEqual([{
      path: "src/a.ts",
      line: 10,
      origin: "brief",
      text: "see `src/b.ts:20` (edited): details",
    }])
    const blank = await failure(parseReview("## Review 2026-12-03\n- [post] `src/a.ts:2` (brief):    \n"))
    expect(blank.message).toBe(POST_LINE_INVALID)
  })

  test("COMMENT with comments but no summary is still refused", async () => {
    const review = await Effect.runPromise(parseReview("## Review 2026-12-03\n- [post] `src/a.ts:2` (brief): keep\n"))
    const comment = await failure(requireText("COMMENT", review))
    const changes = await failure(requireText("REQUEST_CHANGES", review))
    expect(comment.message).toBe("a COMMENT or REQUEST_CHANGES review needs a [summary] line")
    expect(changes.message).toBe("a COMMENT or REQUEST_CHANGES review needs a [summary] line")
  })

  test("parses the post command and rejects a bad event, a missing event, and a bad pull request", async () => {
    const args = await Effect.runPromise(parseArgs([
      "post",
      "--pr",
      "https://github.com/example-org/example-repo/pull/12",
      "--event",
      "APPROVE",
    ]))
    expect(args.command).toEqual({
      _tag: "post",
      pr: { owner: "example-org", repo: "example-repo", number: 12 },
      event: "APPROVE",
    })
    const badEvent = await failure(parseArgs(["post", "--pr", "example-org/example-repo#12", "--event", "comment"]))
    expect(badEvent.message).toContain(EVENT_INVALID)
    expect(exitCodeFor(badEvent)).toBe(EXIT_BAD_ARGS)
    const missingEvent = await failure(parseArgs(["post", "--pr", "example-org/example-repo#12"]))
    expect(missingEvent.message).toContain(EVENT_MISSING)
    const badPr = await failure(parseArgs(["post", "--pr", "nope", "--event", "COMMENT"]))
    expect(badPr._tag).toBe("BadArgumentsError")
    expect(exitCodeFor(badPr)).toBe(EXIT_BAD_ARGS)
  })
})
