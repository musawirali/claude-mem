import { describe, expect, test } from "bun:test"
import { isBot } from "../../src/github/is-bot.ts"
import { selectActivity } from "../../src/run/select-activity.ts"
import { botOnlyPull, samplePull } from "../helpers/sample-pr.ts"

const IGNORE = new Set(["copilot-pull-request-reviewer"])

describe("bots", () => {
  test("drops typename Bot, a [bot] suffix, and the ignore list", () => {
    expect(isBot({ login: "ada", typename: "Bot" }, IGNORE)).toBe(true)
    expect(isBot({ login: "dependabot[bot]", typename: "User" }, IGNORE)).toBe(true)
    expect(isBot({ login: "copilot-pull-request-reviewer", typename: "User" }, IGNORE)).toBe(true)
    expect(isBot({ login: "ada", typename: "User" }, IGNORE)).toBe(false)
  })

  test("keeps a thread I joined and drops the bot reply", () => {
    const activity = selectActivity(samplePull(), "ada", IGNORE)
    expect(activity?.threads.length).toBe(1)
    const comments = activity?.threads[0]?.comments ?? []
    expect(comments.map((comment) => comment.who)).toEqual(["me", "grace"])
  })

  test("skips a pull request that only a bot touched", () => {
    expect(selectActivity(botOnlyPull(), "ada", IGNORE)).toBeNull()
  })
})
