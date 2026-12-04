import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { loadPatterns, scrubText } from "../../src/scrub/secret-scrubber.ts"

describe("secret scrubber", () => {
  test("the shared fixture matches the shared expected output", () => {
    const patterns = readFileSync(new URL("../../../plugin/shared/secret-patterns.txt", import.meta.url), "utf8")
    const input = readFileSync(new URL("../../../test/fixtures/secrets.txt", import.meta.url), "utf8")
    const expected = readFileSync(new URL("../../../test/fixtures/secrets.expected.txt", import.meta.url), "utf8")
    const loaded = loadPatterns(patterns)
    if (!loaded.ok) throw new Error(loaded.line)
    expect(scrubText(input, loaded.patterns)).toBe(expected)
  })

  test("a pattern that does not compile fails the load", () => {
    const loaded = loadPatterns("(\n")
    expect(loaded.ok).toBe(false)
  })
})
