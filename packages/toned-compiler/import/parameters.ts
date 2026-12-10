/**
 * The custom properties a page sets on its elements, as the brand's typed
 * parameters.
 *
 * A page that writes `--i: 3` on a card and reads `var(--i)` in a delay is
 * passing a parameter. The site system declares each as a token named as the
 * property: `'number'` when every value the page gives is a unitless number,
 * otherwise the exact list of values. A value that reads a variable the page
 * changes at runtime stays raw, and the list holds the rest. A property a
 * script also sets is a parameter only as a number: the script's values are
 * unknown, so no list could hold them.
 *
 * @module import/parameters
 */
import type { Outcome, Use } from './vocabulary.ts'

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/

export type BrandParameters = {
  parameters: Record<string, 'number' | string[]>
  outcomes: Map<number, Outcome>
}

export function brandParameters(
  uses: readonly Use[],
  scripted: ReadonlySet<string> = new Set(),
): BrandParameters {
  const byName = new Map<string, Use[]>()
  for (const use of uses) {
    if (!use.property.startsWith('--')) continue
    if (use.runtime?.length || /var\(/.test(use.value)) continue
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
  return { parameters, outcomes }
}
