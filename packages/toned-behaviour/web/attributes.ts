/**
 * The web attributes for a part's semantics: what a server render writes and
 * what the web host keeps in sync. Hosts for other platforms map the same
 * semantics to their own accessibility props.
 *
 * @module web/attributes
 */

import type { AriaState, PartSemantics } from '../kernel.ts'

// `current` false means "not the current one", which ARIA spells by leaving
// the attribute off; every other state writes "false".
const ariaValue = (
  key: AriaState,
  value: boolean | string,
): string | undefined => {
  if (value === false && key === 'current') return undefined
  return String(value)
}

export function toAttributes(semantics: PartSemantics): Record<string, string> {
  const attributes: Record<string, string> = { 'data-part': semantics.part }
  if (semantics.id) attributes['id'] = semantics.id
  if (semantics.role) attributes['role'] = semantics.role
  if (semantics.roleDescription)
    attributes['aria-roledescription'] = semantics.roleDescription
  for (const [key, target] of Object.entries(semantics.relations))
    attributes[`aria-${key}`] = target
  for (const [key, value] of Object.entries(semantics.aria)) {
    const written = ariaValue(key as AriaState, value)
    if (written !== undefined) attributes[`aria-${key}`] = written
  }
  for (const [name, on] of Object.entries(semantics.states))
    if (on) attributes[`data-${name}`] = ''
  if (semantics.hidden) attributes['hidden'] = ''
  if (semantics.tabStop !== undefined)
    attributes['tabindex'] = semantics.tabStop ? '0' : '-1'
  return attributes
}
