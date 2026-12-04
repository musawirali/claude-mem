import { NO_BODY } from "../constants.ts"
import type { VerdictView } from "../domain/harvested-activity.ts"
import { bullet } from "./bullet.ts"
import { cutBody } from "./cut-body.ts"

/**
 * The verdict section. Empty when I submitted no reviews.
 */
export function renderVerdicts(reviews: readonly VerdictView[]): string {
  if (reviews.length === 0) return ""
  const lines = reviews.map((review) => {
    const body = review.body.length === 0 ? NO_BODY : cutBody(review.body)
    return bullet(`${review.at} ${review.state}: `, body)
  })
  return `## My verdicts\n${lines.join("\n")}`
}
