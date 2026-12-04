import { LOG_COMPONENT } from "../constants.ts"

/**
 * One log line: `[YYYY-MM-DD HH:MM:SS] harvest: message`. The clock is UTC.
 */
export function formatLogLine(epochMs: number, message: string): string {
  const iso = new Date(epochMs).toISOString()
  const day = iso.slice(0, 10)
  const time = iso.slice(11, 19)
  return `[${day} ${time}] ${LOG_COMPONENT}: ${message.replaceAll("\n", " ")}`
}
