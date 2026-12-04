import type { Actor } from "../domain/actor.ts"

/**
 * GitHub logins compare case-insensitively.
 */
export function isMe(actor: Actor | null, login: string): boolean {
  if (actor === null) return false
  return actor.login.toLowerCase() === login.toLowerCase()
}
