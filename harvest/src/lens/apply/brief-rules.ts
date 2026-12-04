import type { ClassifierOutput } from "../model/classifier-output.ts"
import { isNewRule } from "../model/classifier-output.ts"

/**
 * New keys that have at least one organic item. A key whose items are all `brief` is absent:
 * the brief can keep a rule alive, but it cannot create one.
 */
export const organicNewKeys = (output: ClassifierOutput): ReadonlySet<string> => {
  const sources = new Map<string, boolean>()
  for (const pr of output.prs) {
    for (const item of pr.items) {
      if (!isNewRule(item)) {
        continue
      }
      sources.set(item.newKey, (sources.get(item.newKey) ?? false) || item.source === "organic")
    }
  }
  const kept = new Set<string>()
  for (const [key, organic] of sources) {
    if (organic) {
      kept.add(key)
    }
  }
  return kept
}

/**
 * Drops new-rule items whose newKey never appears with organic evidence in this batch.
 */
export const dropBriefOnlyRules = (output: ClassifierOutput): ClassifierOutput => {
  const kept = organicNewKeys(output)
  return {
    ...output,
    prs: output.prs.map((pr) => ({
      ...pr,
      items: pr.items.filter((item) => !isNewRule(item) || kept.has(item.newKey)),
    })),
  }
}
