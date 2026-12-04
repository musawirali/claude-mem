import path from "node:path"
import { repoKey } from "../identity/repo-key.ts"
import { briefRelativePath, harvestJsonName, lensRelativePath } from "../vault/note-path.ts"
import {
  ATTEMPTS_FILE,
  BATCH_IN_SUFFIX,
  BATCH_OUT_SUFFIX,
  HARVEST_DIR,
  LENS_JSON_NAME,
  PENDING_FILE,
  PROJECTS_DIR,
  STATE_LENS_DIR,
} from "./constants.ts"

/** Absolute `<state>/lens` directory. */
export const lensDir = (stateDir: string): string => path.resolve(stateDir, STATE_LENS_DIR)

/** Absolute pending list. */
export const pendingPath = (stateDir: string): string => path.join(lensDir(stateDir), PENDING_FILE)

/** Absolute rejected-reply bookkeeping file. */
export const attemptsPath = (stateDir: string): string => path.join(lensDir(stateDir), ATTEMPTS_FILE)

/** True for a batch input or classifier output file name. */
export const isBatchFileName = (name: string): boolean =>
  name.endsWith(BATCH_IN_SUFFIX) || name.endsWith(BATCH_OUT_SUFFIX)

/** Absolute harvested JSON for one PR. The file name is the repo key. */
export const harvestFile = (stateDir: string, repo: string, pr: number): string =>
  path.resolve(stateDir, HARVEST_DIR, harvestJsonName(repo, pr))

/** Absolute brief file. Missing is normal: the PR was never briefed. */
export const briefFile = (vaultDir: string, repo: string, pr: number): string =>
  path.resolve(vaultDir, ...briefRelativePath(repo, pr).split("/"))

/** Absolute review-lens.json. */
export const lensJsonFile = (vaultDir: string, repo: string): string =>
  path.resolve(vaultDir, PROJECTS_DIR, repoKey(repo), LENS_JSON_NAME)

/** Absolute review-lens.md. */
export const lensMdFile = (vaultDir: string, repo: string): string =>
  path.resolve(vaultDir, ...lensRelativePath(repo).split("/"))

/** Absolute batch input path for repo batch k, starting at 1. */
export const batchInFile = (stateDir: string, repo: string, index: number): string =>
  path.join(lensDir(stateDir), `${repoKey(repo)}-${index}${BATCH_IN_SUFFIX}`)

/**
 * The classifier's output path for an in file. Undefined when the name is not a batch input.
 */
export const batchOutFile = (inFile: string): string | undefined =>
  inFile.endsWith(BATCH_IN_SUFFIX)
    ? `${inFile.slice(0, -BATCH_IN_SUFFIX.length)}${BATCH_OUT_SUFFIX}`
    : undefined
