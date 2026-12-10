// Ported from UI SDK (https://github.com/vercel-labs/ui),
// packages/core/src/foundation/focus/collection.ts at 98ba9fd0
// (@ui-sdk/*@0.1.0-beta.5). Copyright 2026 Vercel, Inc. Licensed under the
// Apache License, Version 2.0; see ./LICENSE-ui-sdk in this directory.
//
// Modified by Haelo Health: kept the roving-group helpers our components use
// (stepFor, radioStep, rovingStop, moveIndex); dropped fieldKeepsKey, inOrder,
// scrollToShow and orientationOf, which nothing here needs yet. The kept
// functions behave as upstream; stepFor's arrow choice is split into
// axisKeys and a JUMPS table, the rest differs only in formatting and types.
//
// Keyboard helpers shared by collections like Tabs, Radio Group and Toolbar.
// Pure, so they're unit tested without a DOM, and usable by a native host.

/** A step through a list: how many items, or the first or last. */
export type Step = number | 'first' | 'last'

/** Which axis a list's arrows move along; "both" takes every arrow, like radios. */
export type RovingOrientation = 'horizontal' | 'vertical' | 'both'

/**
 * How many items a key moves focus by, or "first" and "last". Undefined for
 * keys the list doesn't handle, including arrows along the other axis. With
 * "both", every arrow works, like radios: Down and the inline end go forward.
 */
export function stepFor(
  key: string,
  orientation: RovingOrientation,
  rtl: boolean,
): Step | undefined {
  if (orientation === 'both') return radioStep(key, rtl) ?? JUMPS[key]
  const [forward, backward] = axisKeys(orientation, rtl)
  if (key === forward) return 1
  if (key === backward) return -1
  return JUMPS[key]
}

// Home and End jump to the ends in every orientation.
const JUMPS: Partial<Record<string, Step>> = { Home: 'first', End: 'last' }

// The forward and backward arrow along one axis, Left and Right swapped
// right to left. (Split out of stepFor in the port, for our complexity gate.)
function axisKeys(
  orientation: 'horizontal' | 'vertical',
  rtl: boolean,
): [string, string] {
  if (orientation === 'vertical') return ['ArrowDown', 'ArrowUp']
  return rtl ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft']
}

/**
 * The item a radio key moves to: Down and Right go forward, Up and Left back,
 * with Left and Right swapped right to left. Like native radios, both axes work.
 */
export function radioStep(key: string, rtl: boolean): 1 | -1 | undefined {
  if (key === 'ArrowDown' || key === (rtl ? 'ArrowLeft' : 'ArrowRight'))
    return 1
  if (key === 'ArrowUp' || key === (rtl ? 'ArrowRight' : 'ArrowLeft')) return -1
  return undefined
}

/** An item of a roving group, as the tab stop decision sees it. */
export interface RovingCandidate {
  key: string
  /** Whether it can't be activated. */
  disabled: boolean
  /** Whether it can take focus at all. */
  focusable: boolean
  /** Whether it's selected, checked or pressed, so Tab lands on it first. */
  preferred: boolean
}

/**
 * The item that holds a group's one tab stop: the item focused last, when the
 * group remembers one, else the first preferred item that's enabled, else the
 * first enabled one, else the first that can take focus.
 */
export function rovingStop(
  items: readonly RovingCandidate[],
  remembered: string | null = null,
): string | null {
  const focusable = items.filter((item) => item.focusable)
  if (remembered !== null && focusable.some((item) => item.key === remembered))
    return remembered
  const enabled = focusable.filter((item) => !item.disabled)
  return (
    (enabled.find((item) => item.preferred) ?? enabled[0] ?? focusable[0])
      ?.key ?? null
  )
}

/** The index a step lands on, wrapping or stopping at the ends. */
export function moveIndex(
  index: number,
  step: Step,
  count: number,
  loop: boolean,
): number {
  if (step === 'first') return 0
  if (step === 'last') return count - 1
  const next = index + step
  if (loop) return ((next % count) + count) % count
  return Math.max(0, Math.min(count - 1, next))
}
