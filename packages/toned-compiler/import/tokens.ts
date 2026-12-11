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
import { pseudoElementByKey } from '@toned/core/core'
import { SITE_BRIDGES } from '@toned/systems/site'

import type { Rules, Sources } from './structure.ts'
import { words } from './values.ts'
import { STEP_PROPS, type Outcome } from './vocabulary.ts'

const STEP = /^-?\d+(\.\d+)?$/

export type TokenRules = {
  [key: string]: string | number | string[] | TokenRules
}

const BRIDGE_BY_SELECTOR = new Map(
  Object.entries(SITE_BRIDGES).map(([name, bridge]) => [
    bridge.selector as string,
    { name, properties: bridge.properties as readonly string[] },
  ]),
)

/** A vendor pseudo-element block, as the site bridge that styles it. Its
 * values stay raw CSS: a bridge carries them to the pseudo-element. */
function bridgeOf(
  key: string,
  block: Rules,
  where: string,
): [name: string, values: Record<string, string>] {
  const bridge = BRIDGE_BY_SELECTOR.get(key)
  if (!bridge)
    throw new Error(
      `${where}${key}: no site bridge styles this pseudo-element; the site declares ${Object.keys(SITE_BRIDGES).join(', ')}`,
    )
  const values: Record<string, string> = {}
  for (const [property, value] of Object.entries(block)) {
    if (typeof value === 'object' || !bridge.properties.includes(property))
      throw new Error(
        `${where}${key}: the ${bridge.name} bridge styles ${bridge.properties.join(', ')}, not ${property}`,
      )
    values[property] = String(value)
  }
  return [bridge.name, values]
}

export function tokenRules(
  rules: Rules,
  sources: Sources,
  outcomeOf: (id: number) => Outcome | undefined,
  /** Parameters typed as numbers, written as numbers. */
  numeric: ReadonlySet<string>,
  where = '',
  /** The token a block's rules compose for a prop, when more than one sets
   * it: a type role, or a border rule a width and a shorthand share. */
  composedOf: (block: Rules, prop: string) => string | undefined = () =>
    undefined,
): TokenRules {
  const out: TokenRules = {}
  for (const [key, value] of Object.entries(rules)) {
    if (
      typeof value === 'object' &&
      key.startsWith('::') &&
      !pseudoElementByKey(key)
    ) {
      const [name, values] = bridgeOf(key, value, where)
      const bridges = (out['$bridge'] ?? {}) as TokenRules
      bridges[name] = values
      out['$bridge'] = bridges
      continue
    }
    if (typeof value === 'object') {
      out[key] = tokenRules(
        value,
        sources,
        outcomeOf,
        numeric,
        `${where}${key} `,
        composedOf,
      )
      continue
    }
    if (key === '$context' && typeof value === 'string') {
      const names = value.split(' ')
      out[key] = names.length > 1 ? names : value
      continue
    }
    const id = sources.get(rules)?.get(key)
    const outcome = id === undefined ? undefined : outcomeOf(id)
    // A brand definition carries it: the part writes nothing.
    if (outcome?.kind === 'carried') continue
    if (outcome?.kind !== 'token')
      throw new Error(
        `${where}${key}: ${value} has no token outcome (${outcome ? `${outcome.kind}${'reason' in outcome ? `: ${outcome.reason}` : ''}` : 'no declaration'})`,
      )
    const props = outcome.prop.split(' + ')
    const composed =
      props.length === 1 ? composedOf(rules, outcome.prop) : undefined
    const tokens =
      props.length > 1 ? words(outcome.token) : [composed ?? outcome.token]
    if (tokens.length !== props.length)
      throw new Error(
        `${where}${key}: ${props.length} props (${outcome.prop}) but ${tokens.length} tokens (${outcome.token})`,
      )
    for (const [i, prop] of props.entries()) {
      const token = tokens[i]!
      // A later value wins, as in the cascade: it moves to the end.
      delete out[prop]
      out[prop] =
        numeric.has(prop) || (STEP_PROPS.has(prop) && STEP.test(token))
          ? Number(token)
          : token
    }
  }
  return out
}
