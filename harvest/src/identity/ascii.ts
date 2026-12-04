const ASCII_SPACE = /[ \t\n\r\f\v]/u

/**
 * True when `char` is an ASCII space, tab, or line break.
 */
function isAsciiSpace(char: string | undefined): boolean {
  return char !== undefined && ASCII_SPACE.test(char)
}

/**
 * Drops leading and trailing ASCII whitespace. Unicode spaces stay.
 */
export function trimAscii(value: string): string {
  let start = 0
  let end = value.length
  while (start < end && isAsciiSpace(value[start])) start += 1
  while (end > start && isAsciiSpace(value[end - 1])) end -= 1
  return value.slice(start, end)
}

/**
 * Maps `A–Z` to `a–z` and leaves every other character as it is.
 * This is `LC_ALL=C` case folding, not Unicode `toLowerCase`.
 */
export function asciiLower(value: string): string {
  let out = ""
  for (const char of value) {
    const code = char.codePointAt(0)
    out += code !== undefined && code >= 65 && code <= 90 ? String.fromCodePoint(code + 32) : char
  }
  return out
}
