import { spawnSync } from "node:child_process"
import { mkdirSync } from "node:fs"

/**
 * Bundles the harvester to one ESM file with a Node shebang. Dependencies are inlined.
 */
function build(): void {
  mkdirSync("../plugin/dist", { recursive: true })
  const result = spawnSync(
    "bun",
    [
      "build",
      "src/main.ts",
      "--outfile=../plugin/dist/harvest.mjs",
      "--target=node",
      "--format=esm",
      "--banner=#!/usr/bin/env node",
    ],
    { stdio: "inherit" },
  )
  if (result.status !== 0) process.exit(result.status ?? 1)
}

build()
