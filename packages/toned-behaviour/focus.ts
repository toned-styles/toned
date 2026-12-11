/**
 * Focus helpers a behaviour definition imports for the parts that take focus.
 * The kernel only asks a part's helper whether an item holds the tab stop, so
 * a behaviour without focusable parts carries none of this.
 *
 * @module focus
 */

import type { AriaState } from './kernel.ts'

/** What a focus helper sees of an instance when it places the tab stop. */
export interface FocusContext {
  readonly item: number
  /** The item that last had focus, if any. */
  readonly remembered: number | undefined
  /** How many items the host bound; 0 before it binds, as in a server render. */
  readonly count: number
  aria(item: number): Partial<Record<AriaState, boolean | string | undefined>>
  states(item: number): Readonly<Record<string, boolean>>
}

export interface FocusSpec {
  readonly kind: 'self' | 'roving'
  /** The arrows that move a roving tab stop. */
  readonly orientation?: 'horizontal' | 'vertical' | 'both'
  tabStop(context: FocusContext): boolean
}

/** The part is always a tab stop. */
export const focusable: FocusSpec = {
  kind: 'self',
  tabStop: () => true,
}

// Before the host counts the items, as during a server render, the scan for
// the preferred item stops here.
const UNCOUNTED_SCAN = 256

const preferred = (context: FocusContext, at: number) => {
  const aria = context.aria(at)
  return (
    aria.selected === true ||
    aria.checked === true ||
    aria.pressed === true ||
    context.states(at)['current'] === true
  )
}

/**
 * One item holds the tab stop: the one last focused, else the selected,
 * checked, pressed or current one, else the first. The host moves it with
 * the arrows of `orientation` (horizontal unless set).
 */
export const rovingFocus = (
  options: { readonly orientation?: 'horizontal' | 'vertical' | 'both' } = {},
): FocusSpec => ({
  kind: 'roving',
  orientation: options.orientation ?? 'horizontal',
  tabStop(context) {
    if (context.remembered !== undefined)
      return context.remembered === context.item
    const limit = context.count || UNCOUNTED_SCAN
    for (let at = 0; at < limit; at++)
      if (preferred(context, at)) return at === context.item
    return context.item === 0
  },
})
