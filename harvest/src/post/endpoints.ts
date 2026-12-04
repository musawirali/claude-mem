import type { PrRef } from "../domain/pr-ref.ts"
import { HTTP_GET, HTTP_POST } from "../github/http-method.ts"
import { PULL_FILES_PAGE_SIZE } from "./constants.ts"

const GH_API = "api"
const GH_INCLUDE = "--include"
const GH_METHOD = "-X"
const GH_INPUT = "--input"
const GH_STDIN = "-"

/**
 * `GET repos/<owner>/<repo>/pulls/<n>`.
 */
export function pullArgs(pr: PrRef): readonly string[] {
  return [GH_API, GH_INCLUDE, GH_METHOD, HTTP_GET, pullPath(pr)]
}

/**
 * One page of `GET repos/<owner>/<repo>/pulls/<n>/files`. The query is in the URL, not `-f`.
 */
export function pullFileArgs(pr: PrRef, page: number): readonly string[] {
  const endpoint = `${pullPath(pr)}/files?per_page=${PULL_FILES_PAGE_SIZE}&page=${page}`
  return [GH_API, GH_INCLUDE, GH_METHOD, HTTP_GET, endpoint]
}

/**
 * `POST repos/<owner>/<repo>/pulls/<n>/reviews`. The JSON is stdin via `--input -`.
 */
export function reviewArgs(pr: PrRef): readonly string[] {
  return [GH_API, GH_INCLUDE, GH_METHOD, HTTP_POST, GH_INPUT, GH_STDIN, `${pullPath(pr)}/reviews`]
}

/**
 * Shared REST prefix for one pull request.
 */
function pullPath(pr: PrRef): string {
  return `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`
}
