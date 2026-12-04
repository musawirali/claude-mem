import { describe, expect, test } from "bun:test"
import { fileKind } from "../../src/path/file-kind.ts"

describe("fileKind", () => {
  test("first match wins and a lockfile is not config", () => {
    expect(fileKind("pnpm-lock.yaml")).toBe("lockfile")
    expect(fileKind("src/generated/types.ts")).toBe("generated")
    expect(fileKind("src/api.gen.ts")).toBe("generated")
    expect(fileKind("db/migrations/001_init.sql")).toBe("migration")
    expect(fileKind("src/app.test.ts")).toBe("test")
    expect(fileKind("docs/guide.md")).toBe("docs")
    expect(fileKind(".github/workflows/ci.yml")).toBe("config")
    expect(fileKind("Dockerfile")).toBe("config")
    expect(fileKind("src/app.ts")).toBe("code")
  })
})
