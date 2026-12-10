/**
 * The class-name spelling of a static token value. A class attribute splits on
 * whitespace and a selector cannot escape a raw newline, so each whitespace run
 * becomes one `_`: `calc(100% - 34px)` is named `calc(100%_-_34px)`. Outside a
 * string CSS reads any whitespace run alike, and `generate` refuses a token
 * whose values would meet at one name.
 */
export function valueClassName(value: unknown): string {
  return String(value).trim().replace(/\s+/g, '_')
}

/** Throws when two values of a token spell the same class name. */
export function assertDistinctValueClasses(
  token: string,
  values: readonly unknown[],
): void {
  const seen = new Map<string, unknown>()
  for (const value of values) {
    if (value instanceof Number || value instanceof String) continue
    const name = valueClassName(value)
    if (seen.has(name) && seen.get(name) !== value)
      throw new Error(
        `Toned: values ${JSON.stringify(seen.get(name))} and ${JSON.stringify(value)} of token ${token} share the class name ${token}_${name}`,
      )
    seen.set(name, value)
  }
}
