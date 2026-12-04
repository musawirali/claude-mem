import { describe, expect, test } from "bun:test"
import { codeHost, isHttpsCloneUrl } from "../../src/code/git-host.ts"

describe("code host", () => {
  test("a host starts and ends with a letter or digit and contains no double dot", () => {
    expect(codeHost({})).toBe("github.com")
    expect(codeHost({ GH_HOST: "GitHub.Example.com" })).toBe("github.example.com")
    expect(codeHost({ GH_HOST: "github.example.com:443" })).toBe("github.example.com:443")
    expect(codeHost({ GH_HOST: "github..com" })).toBeNull()
    expect(codeHost({ GH_HOST: ".github.com" })).toBeNull()
    expect(codeHost({ GH_HOST: "github.com." })).toBeNull()
    expect(codeHost({ GH_HOST: "-bad.example" })).toBeNull()
    expect(codeHost({ GH_HOST: "bad.example-" })).toBeNull()
    expect(isHttpsCloneUrl("https://github.com/example-org/example-repo.git")).toBe(true)
    expect(isHttpsCloneUrl("https://github..com/example-org/example-repo.git")).toBe(false)
    expect(isHttpsCloneUrl("https://.github.com/example-org/example-repo.git")).toBe(false)
  })
})
