/** Words YAML 1.1 reads as a boolean or null when they are left unquoted. */
const YAML_RESERVED = /^(?:true|false|null|yes|no|on|off|~)$/iu

/** Integers, decimals, and scientific notation. Quoted so they stay strings. */
const YAML_NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/u

/** Characters that are safe inside an unquoted YAML scalar, including the em dash. */
const YAML_PLAIN = /^[A-Za-z0-9 ._/\u2014-]+$/u

/**
 * Quotes a YAML scalar when a plain one would not round-trip as this string.
 * Reserved words, numbers, leading `-` `?` `:`, and surrounding spaces are quoted.
 */
export const yamlPlain = (value: string): string =>
  needsYamlQuotes(value) ? JSON.stringify(value) : value

/** True when `value` must be a quoted YAML scalar. */
const needsYamlQuotes = (value: string): boolean =>
  value.length === 0
  || value !== value.trim()
  || startsYamlPunctuation(value)
  || YAML_RESERVED.test(value)
  || YAML_NUMBER.test(value)
  || !YAML_PLAIN.test(value)

/** True when the first character would start a YAML sequence, key, or nested value. */
const startsYamlPunctuation = (value: string): boolean =>
  value.startsWith("-") || value.startsWith("?") || value.startsWith(":")
