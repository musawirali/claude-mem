/**
 * Double-quotes a YAML scalar and escapes quotes, backslashes, and line breaks.
 */
export function quoteYaml(value: string): string {
  const escaped = value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replaceAll("\r", "\\r").replaceAll("\n", "\\n")
  return `"${escaped}"`
}

/**
 * Leaves a scalar bare when YAML would read it as that same string.
 * Colons inside URLs stay bare, matching the note sample. Titles use {@link quoteYaml} instead.
 */
export function yamlScalar(value: string): string {
  if (value.length === 0) return quoteYaml(value)
  if (/[#"'\\\n\r]/.test(value)) return quoteYaml(value)
  if (/^\s|\s$/.test(value)) return quoteYaml(value)
  if (/^(true|false|null|yes|no|on|off|~)$/i.test(value)) return quoteYaml(value)
  if (/^[-?:,[\]{}#&*!|>%@`]/.test(value)) return quoteYaml(value)
  return value
}
