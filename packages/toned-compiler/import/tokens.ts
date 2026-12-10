/**
 * A section's folded styles in toned's own terms: each raw CSS value replaced
 * by the tokens its declaration's outcome names.
 *
 * The sketch keeps raw CSS so it previews without a system; the port needs
 * the brand's typed props instead. Nesting, keys and order are the sketch's,
 * so both render the same rules. A shorthand outcome (`paddingY + paddingX`)
 * becomes its props in order; the type role a size, line height and tracking
 * share is written once. A value whose declaration has no token outcome is an
 * error, never a fallback: the import's report already counts it.
 *
 * @module import/tokens
 */
import type { Rules, Sources } from './structure.ts'
import { words } from './values.ts'
import type { Outcome } from './vocabulary.ts'

export type TokenRules = { [key: string]: string | number | TokenRules }

export function tokenRules(
  rules: Rules,
  sources: Sources,
  outcomeOf: (id: number) => Outcome | undefined,
  /** Parameters typed as numbers, written as numbers. */
  numeric: ReadonlySet<string>,
  where = '',
): TokenRules {
  const out: TokenRules = {}
  for (const [key, value] of Object.entries(rules)) {
    if (typeof value === 'object') {
      out[key] = tokenRules(
        value,
        sources,
        outcomeOf,
        numeric,
        `${where}${key} `,
      )
      continue
    }
    if (key === '$context') {
      out[key] = value
      continue
    }
    const id = sources.get(rules)?.get(key)
    const outcome = id === undefined ? undefined : outcomeOf(id)
    if (outcome?.kind !== 'token')
      throw new Error(
        `${where}${key}: ${value} has no token outcome (${outcome?.kind ?? 'no declaration'})`,
      )
    const props = outcome.prop.split(' + ')
    const tokens = props.length > 1 ? words(outcome.token) : [outcome.token]
    if (tokens.length !== props.length)
      throw new Error(
        `${where}${key}: ${props.length} props (${outcome.prop}) but ${tokens.length} tokens (${outcome.token})`,
      )
    for (const [i, prop] of props.entries()) {
      const token = tokens[i]!
      // A later value wins, as in the cascade: it moves to the end.
      delete out[prop]
      out[prop] = numeric.has(prop) ? Number(token) : token
    }
  }
  return out
}
