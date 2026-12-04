/**
 * Renders a markdown list item, indenting later lines so they stay in the item.
 */
export function bullet(prefix: string, body: string): string {
  const lines = body.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n")
  const first = lines[0] ?? ""
  const rest = lines.slice(1).map((line) => `  ${line}`)
  return [`- ${prefix}${first}`, ...rest].join("\n")
}
