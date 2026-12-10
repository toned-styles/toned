/**
 * The custom properties a page sets on its elements, as the brand's typed
 * parameters.
 *
 * A page that writes `--i: 3` on a card and reads `var(--i)` in a delay is
 * passing a parameter. The site system declares each as a token named as the
 * property: `'number'` when every value the page gives is a unitless number,
 * otherwise the exact list of values. A value that reads a variable is listed
 * as written: the browser reads the variable where the class applies, as it
 * did where the page set it. A property a
 * script also sets is a parameter only as a number: the script's values are
 * unknown, so no list could hold them.
 *
 * @module import/parameters
 */
import type { RegisteredParameter } from '@toned/systems/site'

import type { SourceRule } from './css.ts'
import type { Outcome, Use } from './vocabulary.ts'

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/

type Registered = {
  -readonly [K in keyof RegisteredParameter]: RegisteredParameter[K]
}

export type BrandParameters = {
  parameters: Record<string, 'number' | string[] | Registered>
  outcomes: Map<number, Outcome>
}

const SYNTAXES: readonly string[] = [
  '<color>',
  '<number>',
  '<length>',
  '<percentage>',
  '<length-percentage>',
  '<angle>',
  '<time>',
] satisfies readonly RegisteredParameter['syntax'][]

/** An `@property` rule, as the registration the site's document layer writes. */
function registration(rule: SourceRule): [name: string, Registered] {
  const name = rule.selector.replace(/^@property\s+/i, '').trim()
  const field = (property: string) =>
    rule.declarations.find((d) => d.property === property)?.value.trim()
  const syntax = field('syntax')?.replace(/^['"]|['"]$/g, '') ?? ''
  if (!SYNTAXES.includes(syntax))
    throw new Error(
      `@property ${name}: syntax '${syntax}' is not one a site registers (${SYNTAXES.join(', ')})`,
    )
  const initial = field('initial-value')
  if (initial === undefined)
    throw new Error(`@property ${name}: no initial-value to register`)
  return [
    name,
    {
      syntax: syntax as RegisteredParameter['syntax'],
      initial,
      inherits: field('inherits') !== 'false',
    },
  ]
}

export function brandParameters(
  uses: readonly Use[],
  scripted: ReadonlySet<string> = new Set(),
  /** The page's `@property` rules. */
  registrations: readonly SourceRule[] = [],
): BrandParameters {
  const byName = new Map<string, Use[]>()
  for (const use of uses) {
    if (!use.property.startsWith('--')) continue
    const list = byName.get(use.property) ?? []
    list.push(use)
    byName.set(use.property, list)
  }
  const parameters: BrandParameters['parameters'] = {}
  const outcomes = new Map<number, Outcome>()
  for (const [name, list] of byName) {
    const values = list.map((use) => use.value.trim())
    const numeric = values.every((value) => NUMBER.test(value))
    if (!numeric && scripted.has(name)) continue
    parameters[name] = numeric ? 'number' : [...new Set(values)]
    for (const [i, use] of list.entries())
      outcomes.set(use.id, { kind: 'token', prop: name, token: values[i]! })
  }
  for (const rule of registrations) {
    const [name, registered] = registration(rule)
    const set = parameters[name]
    if (Array.isArray(set)) registered.values = set
    else if (set === 'number' && registered.syntax !== '<number>')
      throw new Error(
        `@property ${name}: the page sets it to bare numbers, which a ${registered.syntax} does not hold`,
      )
    else if (registered.syntax !== '<number>')
      registered.values = [registered.initial]
    parameters[name] = registered
    for (const declaration of rule.declarations)
      outcomes.set(declaration.id, {
        kind: 'token',
        prop: `@property ${name}`,
        token: `${declaration.property}: ${declaration.value.trim()}`,
      })
  }
  return { parameters, outcomes }
}
