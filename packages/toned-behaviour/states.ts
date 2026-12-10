/**
 * The behaviour states as toned state declarations.
 *
 * A host writes each behaviour state as a `data-<name>` attribute while it is
 * true. Spread these into a system's `conditions.states` and parts style and
 * animate from them like any declared state: `':current': { … }` on a slide,
 * `'Root:held': { … }` on a dot that pauses its fill.
 *
 * @module states
 */
import type { StateDeclaration } from '@toned/core/system'

import type { Behaviour, HoldReason } from './kernel.ts'

export const behaviourStates = {
  /** The selected, checked, pressed or showing item. */
  current: { selector: '[data-current]', relations: ['ancestor', 'sibling'] },
  /** The item that was current before the last change, while it leaves. */
  was: '[data-was]',
  /** An item before the current one in a sequence. */
  done: '[data-done]',
  /** A disclosure's trigger and panel while open. */
  open: { selector: '[data-open]', relations: ['ancestor'] },
  /** A part that has scrolled into view. */
  in: { selector: '[data-in]', relations: ['ancestor'] },
  /** A timed behaviour's root while something holds it. */
  held: { selector: '[data-held]', relations: ['ancestor'] },
} as const satisfies Record<string, StateDeclaration>

export type BehaviourStateName = keyof typeof behaviourStates

/** Every state name a behaviour's parts can write, found from its starting state. */
export function statesOf<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(behaviour: Behaviour<O, S, I, P, H>): ReadonlySet<string> {
  const names = new Set<string>()
  const state = behaviour.init(behaviour.options)
  for (const spec of Object.values<Behaviour<O, S, I, P, H>['parts'][P]>(
    behaviour.parts,
  )) {
    for (const name of Object.keys(
      spec.states?.(state, 0, behaviour.options, { held: false }) ?? {},
    ))
      names.add(name)
  }
  if ((behaviour.holds ?? []).length > 0) names.add('held')
  return names
}
