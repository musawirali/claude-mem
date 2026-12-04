import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { NOTE_SCAN_LIMIT } from "../../src/constants.ts"
import type { ProjectNote } from "../../src/memory/context-fields.ts"
import { projectNotes } from "../../src/memory/project-notes.ts"

const OWNER = "example-org"
const REPO = "example-repo"
const OLD_MTIME = new Date("2020-01-01T00:00:00.000Z")
const MTIME_DAY = new Date("2026-03-03T12:00:00.000Z")

/**
 * Writes one vault-relative note. `mtime` overrides the file's modification time.
 */
function writeNote(vault: string, relative: string, body: string, mtime?: Date): void {
  const file = join(vault, ...relative.split("/"))
  mkdirSync(join(file, ".."), { recursive: true })
  writeFileSync(file, body)
  if (mtime !== undefined) utimesSync(file, mtime, mtime)
}

/**
 * Runs `projectNotes` against a temp vault.
 */
function load(vault: string, scopes: readonly string[]): Promise<readonly ProjectNote[]> {
  return Effect.runPromise(projectNotes(vault, OWNER, REPO, scopes).pipe(Effect.provide(nodeServices)))
}

/**
 * A vault with project, scope, session, decision, and atom notes.
 */
function seed(vault: string): void {
  writeNote(vault, "20-Projects/example-org/example-repo/README.md", "---\ndate: 2026-01-01\n---\nThe example-repo project.\n")
  writeNote(vault, "20-Projects/example-org/example-repo/scopes/apps/web/README.md", "---\ndate: 2026-02-01\n---\nThe web app.\n")
  writeNote(vault, "20-Projects/example-org/example-repo/scopes/apps/api/README.md", "---\ndate: 2026-02-02\n---\nThe api.\n")
  writeNote(vault, "20-Projects/example-org/example-repo/sessions/web-new.md", "---\ndate: 2026-12-01\nscopes: [\"apps/web\"]\n---\nweb\n", OLD_MTIME)
  writeNote(vault, "20-Projects/example-org/example-repo/sessions/web-old.md", "---\ndate: 2026-06-01\nscopes: [\"apps/web\"]\n---\nolder web\n", OLD_MTIME)
  writeNote(vault, "20-Projects/example-org/example-repo/sessions/web-admin.md", "---\ndate: 2026-04-01\nscopes: [\"apps/web-admin\"]\n---\nadmin\n")
  writeNote(vault, "20-Projects/example-org/example-repo/sessions/block.md", "---\ndate: 2026-07-01\nscopes:\n  - \"apps/web\"\n---\nblock list\n")
  writeNote(vault, "20-Projects/example-org/example-repo/sessions/api.md", "---\ndate: 2026-11-01\nscopes: [\"apps/api\"]\n---\napi\n")
  writeNote(vault, "20-Projects/example-org/example-repo/sessions/repo.md", "---\ndate: 2026-12-02\n---\nrepo level\n")
  writeNote(vault, "20-Projects/example-org/example-repo/sessions/empty-scopes.md", "---\ndate: 2026-10-01\nscopes: []\n---\nalso repo level\n")
  writeNote(vault, "20-Projects/example-org/example-repo/sessions/mtime.md", "---\nscopes: [\"apps/web\"]\n---\nno date\n", MTIME_DAY)
  writeNote(vault, "20-Projects/example-org/example-repo/decisions/lock.md", "---\ndate: 2026-08-01\n---\napps/web keeps a lock\n")
  writeNote(vault, "20-Projects/example-org/example-repo/decisions/unrelated.md", "---\ndate: 2026-09-01\n---\nbilling only\n")
  writeNote(vault, "30-Decisions/shared.md", "---\ndate: 2026-07-01\n---\nexample-repo chose this\n")
  writeNote(vault, "30-Decisions/noise.md", "---\ndate: 2026-10-01\n---\nnothing about this project\n")
  writeNote(vault, "30-Decisions/prefix.md", "---\ndate: 2026-11-01\n---\nexample-repo-extra and apps/web-admin\n")
  writeNote(vault, "40-Atoms/atom.md", "---\ndate: 2026-05-01\n---\napps/web invariant\n")
  writeNote(vault, "40-Atoms/name-only.md", "---\ndate: 2026-06-01\n---\nweb\n")
  writeNote(vault, "40-Atoms/skip.md", "---\ndate: 2026-04-01\n---\nunrelated atom\n")
}

describe("project notes", () => {
  test("keeps scoped logs, drops missing files, and orders the capped lists", async () => {
    const vault = mkdtempSync(join(tmpdir(), "project-notes-"))
    try {
      seed(vault)
      const notes = await load(vault, ["apps/web", "apps/missing", ""])
      expect(notes.map((note) => note.path)).toEqual([
        "20-Projects/example-org/example-repo/README.md",
        "20-Projects/example-org/example-repo/scopes/apps/web/README.md",
        "20-Projects/example-org/example-repo/sessions/web-new.md",
        "20-Projects/example-org/example-repo/sessions/web-old.md",
        "20-Projects/example-org/example-repo/sessions/mtime.md",
        "20-Projects/example-org/example-repo/decisions/unrelated.md",
        "20-Projects/example-org/example-repo/decisions/lock.md",
        "30-Decisions/shared.md",
        "40-Atoms/atom.md",
      ])
      expect(notes.map((note) => note.kind)).toEqual([
        "project", "scope", "session", "session", "session", "decision", "decision", "decision", "atom",
      ])
      expect(notes.map((note) => note.date)).toEqual([
        "2026-01-01", "2026-02-01", "2026-12-01", "2026-06-01", "2026-03-03",
        "2026-09-01", "2026-08-01", "2026-07-01", "2026-05-01",
      ])
      expect(notes[0]?.scope).toBe("")
      expect(notes[1]?.scope).toBe("apps/web")
      expect(notes[2]?.scope).toBe("apps/web")
    } finally {
      rmSync(vault, { recursive: true, force: true })
    }
  })

  test("a repo-level pull request uses the three newest logs, including unscoped ones", async () => {
    const vault = mkdtempSync(join(tmpdir(), "project-notes-"))
    try {
      seed(vault)
      const notes = await load(vault, [""])
      const sessions = notes.filter((note) => note.kind === "session").map((note) => note.path)
      expect(sessions).toEqual([
        "20-Projects/example-org/example-repo/sessions/repo.md",
        "20-Projects/example-org/example-repo/sessions/web-new.md",
        "20-Projects/example-org/example-repo/sessions/api.md",
      ])
      expect(notes.some((note) => note.kind === "scope")).toBe(false)
      expect(notes.some((note) => note.path.endsWith("apps/api/README.md"))).toBe(false)
    } finally {
      rmSync(vault, { recursive: true, force: true })
    }
  })

  test("stops at the caps: five matching logs, four decisions, three atoms, fifteen notes", async () => {
    const vault = mkdtempSync(join(tmpdir(), "project-notes-"))
    try {
      writeNote(vault, "20-Projects/example-org/example-repo/README.md", "---\ndate: 2026-01-01\n---\nexample-repo\n")
      writeNote(vault, "20-Projects/example-org/example-repo/scopes/apps/web/README.md", "---\ndate: 2026-01-02\n---\nweb\n")
      writeNote(vault, "20-Projects/example-org/example-repo/scopes/apps/api/README.md", "---\ndate: 2026-01-03\n---\napi\n")
      for (let index = 0; index < 6; index += 1) {
        const day = String(index + 1).padStart(2, "0")
        writeNote(vault, `20-Projects/example-org/example-repo/sessions/s${day}.md`, `---\ndate: 2026-02-${day}\nscopes: ["apps/web"]\n---\nweb\n`)
      }
      for (let index = 0; index < 5; index += 1) {
        const day = String(index + 1).padStart(2, "0")
        writeNote(vault, `20-Projects/example-org/example-repo/decisions/d${day}.md`, `---\ndate: 2026-03-${day}\n---\napps/web\n`)
      }
      for (let index = 0; index < 4; index += 1) {
        const day = String(index + 1).padStart(2, "0")
        writeNote(vault, `40-Atoms/a${day}.md`, `---\ndate: 2026-04-${day}\n---\napps/web\n`)
      }
      const notes = await load(vault, ["apps/web", "apps/api"])
      expect(notes).toHaveLength(15)
      expect(notes.filter((note) => note.kind === "session")).toHaveLength(5)
      expect(notes.filter((note) => note.kind === "decision")).toHaveLength(4)
      expect(notes.filter((note) => note.kind === "atom")).toHaveLength(3)
      expect(notes.some((note) => note.path.endsWith("s01.md"))).toBe(false)
      expect(notes.some((note) => note.path.endsWith("d01.md"))).toBe(false)
      expect(notes.some((note) => note.path.endsWith("a01.md"))).toBe(false)
      expect(notes[0]?.path).toBe("20-Projects/example-org/example-repo/README.md")
      expect(notes[1]?.path).toBe("20-Projects/example-org/example-repo/scopes/apps/web/README.md")
      expect(notes[2]?.path).toBe("20-Projects/example-org/example-repo/scopes/apps/api/README.md")
    } finally {
      rmSync(vault, { recursive: true, force: true })
    }
  })

  test("keeps at most five scope notes, in the order given", async () => {
    const vault = mkdtempSync(join(tmpdir(), "project-notes-"))
    const scopes = ["apps/a", "apps/b", "apps/c", "apps/d", "apps/e", "apps/f"]
    try {
      writeNote(vault, "20-Projects/example-org/example-repo/README.md", "---\ndate: 2026-01-01\n---\nexample-repo\n")
      for (const scope of scopes) {
        writeNote(vault, `20-Projects/example-org/example-repo/scopes/${scope}/README.md`, `---\ndate: 2026-02-01\n---\n${scope}\n`)
      }
      const notes = await load(vault, scopes)
      expect(notes.filter((note) => note.kind === "scope").map((note) => note.scope)).toEqual([
        "apps/a", "apps/b", "apps/c", "apps/d", "apps/e",
      ])
    } finally {
      rmSync(vault, { recursive: true, force: true })
    }
  })

  test("ignores index.md and conflict copies in every folder scan", async () => {
    const vault = mkdtempSync(join(tmpdir(), "project-notes-"))
    try {
      writeNote(vault, "20-Projects/example-org/example-repo/README.md", "---\ndate: 2026-01-01\n---\nexample-repo\n")
      writeNote(vault, "20-Projects/example-org/example-repo/decisions/index.md", "---\ndate: 2026-12-01\n---\nexample-repo\n")
      writeNote(vault, "20-Projects/example-org/example-repo/decisions/kept.md", "---\ndate: 2026-01-02\n---\nbilling only\n")
      writeNote(vault, "20-Projects/example-org/example-repo/decisions/kept 1.md", "---\ndate: 2026-12-02\n---\nexample-repo\n")
      writeNote(vault, "30-Decisions/index.md", "---\ndate: 2026-12-03\n---\nexample-repo\n")
      writeNote(vault, "40-Atoms/index.md", "---\ndate: 2026-12-03\n---\nexample-repo\n")
      writeNote(vault, "40-Atoms/kept.md", "---\ndate: 2026-01-03\n---\nexample-repo\n")
      writeNote(vault, "40-Atoms/kept 2.md", "---\ndate: 2026-12-04\n---\nexample-repo\n")
      const notes = await load(vault, [])
      expect(notes.map((note) => note.path)).toEqual([
        "20-Projects/example-org/example-repo/README.md",
        "20-Projects/example-org/example-repo/decisions/kept.md",
        "40-Atoms/kept.md",
      ])
    } finally {
      rmSync(vault, { recursive: true, force: true })
    }
  })

  test("a folder scan reads only its 200 newest files", async () => {
    const vault = mkdtempSync(join(tmpdir(), "project-notes-"))
    const recent = new Date("2026-06-01T00:00:00.000Z")
    const ancient = new Date("2010-01-01T00:00:00.000Z")
    try {
      writeNote(vault, "20-Projects/example-org/example-repo/README.md", "---\ndate: 2026-01-01\n---\nexample-repo\n")
      for (let index = 0; index < NOTE_SCAN_LIMIT; index += 1) {
        const name = `n${String(index).padStart(3, "0")}.md`
        writeNote(vault, `20-Projects/example-org/example-repo/decisions/${name}`, "---\ndate: 2020-01-01\n---\nold\n", recent)
      }
      writeNote(vault, "20-Projects/example-org/example-repo/decisions/ancient.md", "---\ndate: 2026-08-01\n---\nexample-repo\n", ancient)
      const notes = await load(vault, [])
      const decisions = notes.filter((note) => note.kind === "decision")
      expect(decisions.some((note) => note.path.endsWith("ancient.md"))).toBe(false)
      expect(decisions.every((note) => note.date === "2020-01-01")).toBe(true)
    } finally {
      rmSync(vault, { recursive: true, force: true })
    }
  })
})
