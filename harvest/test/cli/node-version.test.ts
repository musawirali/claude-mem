import { describe, expect, test } from "bun:test"
import { nodeVersionSupported } from "../../src/cli/node-version.ts"

describe("node version", () => {
  test("accepts 22.19 and newer, and rejects anything older", () => {
    expect(nodeVersionSupported("22.19.0")).toBe(true)
    expect(nodeVersionSupported("22.19.1")).toBe(true)
    expect(nodeVersionSupported("23.0.0")).toBe(true)
    expect(nodeVersionSupported("22.18.9")).toBe(false)
    expect(nodeVersionSupported("20.19.0")).toBe(false)
    expect(nodeVersionSupported("22")).toBe(false)
  })
})
