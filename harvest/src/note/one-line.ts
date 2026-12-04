/**
 * Collapses line breaks so a title stays on one heading or index line.
 */
export function oneLine(value: string): string {
  return value.replaceAll("\r\n", " ").replaceAll("\n", " ").replaceAll("\r", " ")
}
