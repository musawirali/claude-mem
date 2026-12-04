import type { Actor } from "../domain/actor.ts"

/**
 * A login is a bot when GraphQL says so, the login ends in `[bot]`, or the ignore list names it.
 * The ignore list is already lowercased.
 */
export function isBot(actor: Actor | null, ignore: ReadonlySet<string>): boolean {
  if (actor === null) return false
  if (actor.typename === "Bot") return true
  if (actor.login.endsWith("[bot]")) return true
  return ignore.has(actor.login.toLowerCase())
}
