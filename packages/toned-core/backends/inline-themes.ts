/**
 * Theme switching for inline (email) output.
 *
 * Inline styles render one theme. A client switches theme only through a CSS
 * rule, and an inline style beats every rule unless the rule is `!important`.
 * So the default theme renders inline, every token value whose output differs
 * in another theme gets a deterministic `tnd-<token>-<value>` class, and
 * `themeCss` holds that theme's `!important` overrides for those classes.
 *
 * Both sides derive from the system and the palette alone: the CSS lists every
 * theme-dependent token value the system declares, so it never depends on which
 * sheets were resolved first. Its size is bounded by the token value lists.
 *
 * @module backends/inline-themes
 */

import type { ResolvedOperation } from '../core/plan.ts'
import { foldOperations } from '../core/plan.ts'
import { resolveToken } from '../core/resolve.ts'
import type { Palette } from '../system/palette.ts'
import type { Tokens, TokenSystem } from '../types/index.ts'
import type { AnyDeclaration } from '../types/system.ts'
import { camelToKebab, withCssUnit } from '../utils/css.ts'
import type { OutputBackend, ResolvedProps } from './index.ts'
import { inlineBackend } from './inline.ts'

/** Ancestor selectors that also switch to a theme, e.g. Outlook.com's `[data-ogsc]`. */
export type ThemeSelectors = Readonly<Record<string, readonly string[]>>

export interface InlineThemes {
  /** The default theme's token snapshot, rendered inline. */
  tokens: Tokens
  backend: OutputBackend
  /** The `<style>` text that switches the marked values to the other themes. */
  css: string
}

/** One theme's tokens: the palette's values for it over the caller's tokens. */
export function paletteTokens(
  palette: Palette,
  theme: string,
  base: Tokens,
): Tokens {
  const tokens: Record<string, unknown> = { ...base }
  for (const [name, value] of Object.entries(palette.tokens))
    tokens[name] =
      typeof value === 'string'
        ? value
        : (value[theme] ?? value[palette.fallbackTheme!])
  return tokens as Tokens
}

const slug = (value: unknown) => String(value).replace(/[^\w-]/g, '_')

/**
 * Compare every finite token value across the palette's themes, and build the
 * backend that marks a part with the classes of the values it renders.
 */
export function inlineThemes(
  system: TokenSystem<AnyDeclaration>,
  palette: Palette,
  base: Tokens,
  selectors: ThemeSelectors = {},
): InlineThemes {
  for (const theme of Object.keys(selectors))
    if (!(theme in palette.themes))
      throw new Error(
        `Toned inline themes: selectors name theme '${theme}', which the palette does not declare`,
      )
  const others = Object.keys(palette.themes).filter(
    (theme) => theme !== palette.defaultTheme,
  )
  const tokens = paletteTokens(palette, palette.defaultTheme, base)
  const themed = others.map((theme) => ({
    theme,
    meta: palette.themes[theme]!,
    tokens: paletteTokens(palette, theme, base),
    rules: [] as string[],
  }))

  // token → value → class, for each value whose output changes in some theme.
  const marked = new Map<string, Map<unknown, string>>()
  const owners = new Map<string, string>()
  for (const [token, config] of Object.entries(
    system.system as Record<string, { values?: readonly unknown[] }>,
  )) {
    if (!Array.isArray(config?.values)) continue
    for (const value of config.values) {
      const light = resolveToken(system, token, value, tokens, 'web')
      const name = `tnd-${slug(token)}-${slug(value)}`
      for (const entry of themed) {
        const fields = resolveToken(system, token, value, entry.tokens, 'web')
        const changed = Object.entries(fields).filter(
          ([field, output]) => light[field] !== output,
        )
        if (!changed.length) continue
        const owner = `${token}\u0000${String(value)}`
        if ((owners.get(name) ?? owner) !== owner)
          throw new Error(
            `Toned inline themes: class '${name}' would name two token values; rename one`,
          )
        owners.set(name, owner)
        let values = marked.get(token)
        if (!values) marked.set(token, (values = new Map()))
        values.set(value, name)
        const body = changed
          .map(
            ([field, output]) =>
              `${camelToKebab(field)}:${String(withCssUnit(field, output))} !important`,
          )
          .join(';')
        entry.rules.push(`.${name}{${body}}`)
      }
    }
  }

  const schemes = Object.values(palette.themes)
    .map((meta) => meta.colorScheme)
    .filter(Boolean)
  const css = [
    ...(themed.some((entry) => entry.rules.length) && schemes.length > 1
      ? [`:root{color-scheme:${[...new Set(schemes)].join(' ')}}`]
      : []),
    ...themed.flatMap((entry) => {
      if (!entry.rules.length) return []
      const blocks: string[] = []
      if (entry.meta.colorScheme)
        blocks.push(
          `@media (prefers-color-scheme: ${entry.meta.colorScheme}){${entry.rules.join('')}}`,
        )
      for (const selector of selectors[entry.theme] ?? [])
        blocks.push(entry.rules.map((rule) => `${selector} ${rule}`).join(''))
      return blocks
    }),
  ].join('\n')

  const classOf = (operation: ResolvedOperation) =>
    marked.get(operation.origin.token)?.get(operation.tokenValue)

  const backend: OutputBackend = Object.freeze({
    ...inlineBackend,
    resolvePlan(operations: readonly ResolvedOperation[]): ResolvedProps {
      const props = inlineBackend.resolve(foldOperations(operations))
      // A value's class applies only while it still writes every field it
      // writes: a later declaration of one field would be undone by the rule.
      const winners = new Map<string, ResolvedOperation>()
      for (const operation of operations)
        if (operation.value !== undefined)
          winners.set(operation.field, operation)
      const classes = new Set<string>()
      const lost = new Set<string>()
      for (const operation of operations) {
        const name = classOf(operation)
        if (!name || operation.value === undefined) continue
        const winner = winners.get(operation.field)
        if (winner && classOf(winner) === name) classes.add(name)
        else lost.add(name)
      }
      const className = [...classes].filter((name) => !lost.has(name)).join(' ')
      return className ? Object.freeze({ ...props, className }) : props
    },
  })
  return { tokens, backend, css }
}
