import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

/** A throwaway vault and state directory. */
export interface Home {
  readonly root: string
  readonly vault: string
  readonly state: string
}

/**
 * Creates an empty vault and state directory under the OS temp dir.
 */
export const makeHome = async (): Promise<Home> => {
  const root = await mkdtemp(path.join(tmpdir(), "lens-"))
  const vault = path.join(root, "vault")
  const state = path.join(root, "state")
  await mkdir(vault, { recursive: true })
  await mkdir(state, { recursive: true })
  return { root, vault, state }
}

/**
 * Deletes the temp directory. Safe to call when the directory is already gone.
 */
export const removeHome = (home: Home): Promise<void> =>
  rm(home.root, { recursive: true, force: true })

/**
 * Writes a text file, creating parent directories.
 */
export const writeText = async (file: string, text: string): Promise<void> => {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text)
}

/**
 * Writes pretty JSON with a trailing newline.
 */
export const writeJson = async (file: string, value: unknown): Promise<void> => {
  await writeText(file, `${JSON.stringify(value, null, 2)}\n`)
}

/**
 * Reads a text file. The lens files under test are all UTF-8.
 */
export const readText = (file: string): Promise<string> => readFile(file, "utf8")

/**
 * A stable digest of every file under `root`, so a rejected apply can be proved
 * not to have touched the disk. Paths are relative and sorted.
 */
export const digest = async (root: string): Promise<string> => {
  const files = await walk(root)
  const parts: string[] = []
  for (const file of files.sort()) {
    parts.push(`FILE ${path.relative(root, file)}\n${await readFile(file, "utf8")}`)
  }
  return parts.join("\n---\n")
}

/**
 * Every file under `directory`, following subdirectories.
 */
const walk = async (directory: string): Promise<string[]> => {
  const found: string[] = []
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      found.push(...await walk(full))
    } else if (entry.isFile()) {
      found.push(full)
    }
  }
  return found
}
