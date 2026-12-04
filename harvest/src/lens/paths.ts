import path from "node:path"
import { parseProjectKey } from "../identity/index.ts"
import { isOwnerDir } from "../fs/real-owner.ts"
import { briefRelativePath, lensRelativePath } from "../vault/note-path.ts"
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

/** The two segments of a project key, or empty strings when it is not one. */
const segments = (project: string): { readonly owner: string; readonly repo: string } =>
  parseProjectKey(project) ?? { owner: "", repo: "" }

/** Absolute `<state>/lens` directory. */
export const lensDir = (stateDir: string): string => path.resolve(stateDir, STATE_LENS_DIR)

/** Absolute pending list. */
export const pendingPath = (stateDir: string): string => path.join(lensDir(stateDir), PENDING_FILE)

/** Absolute rejected-reply bookkeeping file. */
export const attemptsPath = (stateDir: string): string => path.join(lensDir(stateDir), ATTEMPTS_FILE)

/** True for a batch input or classifier output file name. */
export const isBatchFileName = (name: string): boolean =>
  name.endsWith(BATCH_IN_SUFFIX) || name.endsWith(BATCH_OUT_SUFFIX)

/** Absolute harvested JSON for one PR. `project` is `<owner>/<repo>`. */
export const harvestFile = (stateDir: string, project: string, pr: number): string => {
  const parts = segments(project)
  return path.resolve(stateDir, HARVEST_DIR, parts.owner, `${parts.repo}-${pr}.json`)
}

/** Absolute brief file. Missing is normal: the PR was never briefed. */
export const briefFile = (vaultDir: string, project: string, pr: number): string => {
  const parts = segments(project)
  return path.resolve(vaultDir, ...briefRelativePath(parts.owner, parts.repo, pr).split("/"))
}

/** Absolute review-lens.json. `project` is `<owner>/<repo>`. */
export const lensJsonFile = (vaultDir: string, project: string): string => {
  const parts = segments(project)
  return path.resolve(vaultDir, PROJECTS_DIR, parts.owner, parts.repo, LENS_JSON_NAME)
}

/** Absolute review-lens.md. */
export const lensMdFile = (vaultDir: string, project: string): string => {
  const parts = segments(project)
  return path.resolve(vaultDir, ...lensRelativePath(parts.owner, parts.repo).split("/"))
}

/** Absolute batch input path `<state>/lens/<owner>/<repo>-<k>.in.json`. */
export const batchInFile = (stateDir: string, project: string, index: number): string => {
  const parts = segments(project)
  return path.join(lensDir(stateDir), parts.owner, `${parts.repo}-${index}${BATCH_IN_SUFFIX}`)
}

/**
 * The classifier's output path for an in file. Undefined when the name is not a batch input.
 */
export const batchOutFile = (inFile: string): string | undefined =>
  inFile.endsWith(BATCH_IN_SUFFIX)
    ? `${inFile.slice(0, -BATCH_IN_SUFFIX.length)}${BATCH_OUT_SUFFIX}`
    : undefined

/** True when `name` is a canonical owner segment, so it can be a lens subdirectory. */
export { isOwnerDir }
