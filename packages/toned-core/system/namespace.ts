/** A namespace is a build identity, not a selector scope or a runtime theme. */
export function validateSystemId(id: string): string {
  if (!/^[a-z][a-z0-9-]*$/.test(id))
    throw new Error(
      'Toned: system id must be a lowercase kebab-case CSS identifier',
    )
  return id
}
/** Applies `transform` to the parts of `value` outside quoted strings, comments
 * and `url()`, which namespacing leaves as they are. */
export const outsideStrings = (
  value: string,
  transform: (text: string) => string,
) =>
  value
    .split(
      // A quoted url ends at its closing quote, not at a `)` inside it
      // (a data URL svg carries `url(%23id)`).
      /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|url\(\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^)'"]*)\s*\))/g,
    )
    .map((piece, i) => (i % 2 ? piece : transform(piece)))
    .join('')
export function externalCssVariables(
  names: readonly string[] = [],
): readonly string[] {
  if (names.some((name) => !/^--[a-zA-Z_][\w-]*$/.test(name)))
    throw new Error(
      'Toned: external CSS variables must be complete custom-property names',
    )
  return Object.freeze([...new Set(names)].sort())
}
/**
 * A bridge parameter (`--toned-b-<bridge>-<prop>`) keeps its name in every
 * system: core writes it (from `$bridge` or a bridge token) and the bridge's
 * own rule reads it, and native hosts map the same name to a prop. Renaming
 * it would make the name depend on which system wrote it.
 */
const BRIDGE_PARAMETER = /^--toned-b-/
const parameters = (value: string, id: string, external: ReadonlySet<string>) =>
  outsideStrings(value, (part) =>
    // A variable name starts a token: `--` inside a class name
    // (`.toned-scroll-button--hover-opacity`) is part of that name.
    part.replace(/(?<![\w-])--[a-zA-Z_][\w-]*/g, (name) =>
      external.has(name) || BRIDGE_PARAMETER.test(name)
        ? name
        : `--${id}-${name.slice(2)}`,
    ),
  )
/** Renames the variables of declarations and at-rule preludes (`@property
 * --x`). A rule's selector is left to the class pass: a class may start with
 * `--` (a token for the parameter `--t` names its classes `--t_<value>`). */
const declarationParameters = (
  css: string,
  id: string,
  external: ReadonlySet<string>,
) =>
  css.replace(/([^{}]*)([{}]|$)/g, (_match, text: string, brace: string) => {
    if (brace !== '{' || text.trimStart().startsWith('@'))
      return parameters(text, id, external) + brace
    // Declarations can precede a nested rule's selector in the same run.
    const cut = text.lastIndexOf(';') + 1
    return (
      parameters(text.slice(0, cut), id, external) + text.slice(cut) + brace
    )
  })
const animations = (value: string, id: string) =>
  value.replace(/(?<![\w-])toned_([\w-]+)/g, `${id}-toned_$1`)
export function namespaceCss(
  css: string,
  id: string,
  options?: { scope?: string; externalCssVariables?: readonly string[] },
): string {
  validateSystemId(id)
  const external = new Set(externalCssVariables(options?.externalCssVariables))
  return outsideStrings(declarationParameters(css, id, external), (part) =>
    animations(part, id),
  ).replace(/([^{}]+)\{/g, (block, selector: string) => {
    if (selector.trimStart().startsWith('@')) return block
    // The caller's scope prefixes every selector in the list, each possibly
    // after whitespace (a later rule, a list item, a rule inside an at-rule).
    return `${selectorList(selector)
      .map((item) => {
        const lead = item.length - item.trimStart().length
        const scoped =
          options?.scope && item.startsWith(`${options.scope} `, lead)
            ? lead + options.scope.length + 1
            : lead
        return (
          item.slice(0, scoped) +
          outsideStrings(item.slice(scoped), (part) =>
            part.replace(
              /\.((?:\\.|[-_a-zA-Z])(?:\\.|[-_a-zA-Z0-9])*)/g,
              (_match, name: string) =>
                name === '_' || name === '_s' ? `.${name}` : `.${id}--${name}`,
            ),
          )
        )
      })
      .join(',')}{`
  })
}
/** Splits a selector list on its top-level commas, keeping each item's spacing. */
function selectorList(selector: string): string[] {
  const items: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[') depth++
    else if (char === ')' || char === ']') depth--
    else if (char === ',' && depth === 0) {
      items.push(selector.slice(start, i))
      start = i + 1
    }
  }
  items.push(selector.slice(start))
  return items
}
export function namespaceOutput<
  T extends { style: object; className?: string },
>(
  output: T,
  id: string,
  options?: { externalCssVariables?: readonly string[] },
): T {
  validateSystemId(id)
  const external = new Set(externalCssVariables(options?.externalCssVariables))
  const style: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(output.style)) {
    style[key.startsWith('--') ? parameters(key, id, external) : key] =
      typeof value === 'string'
        ? outsideStrings(parameters(value, id, external), (part) =>
            animations(part, id),
          )
        : value
  }
  return {
    ...output,
    style,
    ...(output.className !== undefined
      ? {
          className: output.className
            .split(/\s+/)
            .filter(Boolean)
            .map((name) =>
              name === '_' || name === '_s' ? name : `${id}--${name}`,
            )
            .join(' '),
        }
      : {}),
  }
}
