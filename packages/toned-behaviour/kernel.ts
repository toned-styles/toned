/**
 * The behaviour kernel: a pure store of a behaviour's state, the semantics
 * of each of its parts, and the intents that change it.
 *
 * It owns no DOM, no React and no timers. A host (./web, ./react, a native
 * host) reads `semantics` or `attributes`, maps its events to `trigger`,
 * reports `hold` and `release`, and drives `elapse` from a clock.
 *
 * @module kernel
 */

import { DEV } from '#dev'

/** The ARIA states a part may carry: a closed set, so every host can map each one. */
export const ARIA_STATES = [
  'selected',
  'checked',
  'expanded',
  'disabled',
  'busy',
  'invalid',
  'pressed',
  'current',
] as const
export type AriaState = (typeof ARIA_STATES)[number]

/** The events a host maps to a part's intents. */
export const PART_EVENTS = [
  'activate',
  'focus',
  'enter',
  'leave',
  'animationend',
  /** The part first came into view. */
  'visible',
  /** A horizontal touch swipe that moved left or right. */
  'swipe-left',
  'swipe-right',
] as const
export type PartEvent = (typeof PART_EVENTS)[number]

/** The reasons a timed behaviour can be held. */
export const HOLD_REASONS = [
  'hover',
  'focus',
  'hidden',
  'offscreen',
  'reduced-motion',
] as const
export type HoldReason = (typeof HOLD_REASONS)[number]

export type FocusMode = 'none' | 'self' | 'roving'

/** What a reducer sees besides the state. */
export interface IntentContext<O> {
  /** The item the intent came from, or 0 for a part that is not an item. */
  readonly item: number
  readonly options: Readonly<O>
  /** How many items of a part the host has bound; 0 before it binds. */
  count(part: string): number
}

export type Reducer<S, O> = (state: S, context: IntentContext<O>) => S

/** What a part's states see of the instance besides its state. */
export interface PartStatus {
  /** Whether any hold is active. */
  readonly held: boolean
}

type ByItem<S, O, T> = (
  state: S,
  item: number,
  options: Readonly<O>,
  status: PartStatus,
) => T

export interface PartSpec<S, O, I extends string, P extends string> {
  /** One part per item, indexed from 0, rather than one part. */
  readonly item?: boolean
  readonly role?: string
  readonly roleDescription?: string
  /** `roving` gives one item the tab stop; `self` makes the part focusable. */
  readonly focus?: FocusMode
  /** The arrows that move a roving tab stop; horizontal unless set. */
  readonly orientation?: 'horizontal' | 'vertical' | 'both'
  /** The part (the same item, for item parts) this one controls. */
  readonly controls?: P
  readonly labelledBy?: P
  readonly describedBy?: P
  readonly aria?: ByItem<
    S,
    O,
    Partial<Record<AriaState, boolean | string | undefined>>
  >
  /** Behaviour states, written as `data-<name>` while true. */
  readonly states?: ByItem<S, O, Readonly<Record<string, boolean>>>
  readonly hidden?: ByItem<S, O, boolean>
  readonly on?: Partial<Record<PartEvent, I>>
  /**
   * The holds a host watches on this part rather than on the root: hover and
   * focus within it, or it leaving the screen. A part listed here for a hold
   * replaces the root as that hold's source.
   */
  readonly holds?: readonly HoldReason[]
}

export interface AdvanceSpec<O, I extends string, P extends string> {
  readonly intent: I
  /** The period in milliseconds; 0 or less leaves time alone. */
  readonly every?: (options: Readonly<O>) => number
  /** A part event that advances, on the current item only, as a dot's fill animation ending. */
  readonly on?: { readonly part: P; readonly event: PartEvent }
}

export interface BehaviourDefinition<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
> {
  readonly name: string
  readonly options: O
  readonly init: (options: Readonly<O>) => S
  // Plain records: wrapping these in Readonly stops TypeScript inferring the
  // state type for the part callbacks.
  readonly intents: Record<I, Reducer<S, O>>
  readonly parts: Record<P, PartSpec<S, O, NoInfer<I>, NoInfer<P>>>
  readonly holds?: readonly H[]
  readonly advance?: AdvanceSpec<O, NoInfer<I>, NoInfer<P>>
}

/** A defined behaviour; `createBehaviour` makes instances of it. */
export interface Behaviour<
  O extends object = object,
  S = unknown,
  I extends string = string,
  P extends string = string,
  H extends HoldReason = HoldReason,
> extends BehaviourDefinition<O, S, I, P, H> {
  readonly kind: 'behaviour'
}

export function defineBehaviour<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason = never,
>(definition: BehaviourDefinition<O, S, I, P, H>): Behaviour<O, S, I, P, H> {
  if (DEV) checkDefinition(definition)
  return { ...definition, kind: 'behaviour' }
}

function checkDefinition<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(definition: BehaviourDefinition<O, S, I, P, H>): void {
  for (const [name, part] of Object.entries<PartSpec<S, O, I, P>>(
    definition.parts,
  )) {
    for (const intent of Object.values(part.on ?? {})) {
      if (!(intent in definition.intents))
        throw new Error(
          `${definition.name}.${name} maps an event to the unknown intent "${intent}"`,
        )
    }
  }
  const declared = new Set<string>(definition.holds ?? [])
  for (const [name, part] of Object.entries<PartSpec<S, O, I, P>>(
    definition.parts,
  )) {
    for (const reason of part.holds ?? []) {
      if (!declared.has(reason))
        throw new Error(
          `${definition.name}.${name} watches the undeclared hold "${reason}"`,
        )
    }
  }
  if (definition.advance && !(definition.advance.intent in definition.intents))
    throw new Error(
      `${definition.name} advances by the unknown intent "${definition.advance.intent}"`,
    )
}

/** A part's meaning, for any host: what `attributes` writes on the web. */
export interface PartSemantics {
  readonly part: string
  readonly id: string | undefined
  readonly role: string | undefined
  readonly roleDescription: string | undefined
  readonly aria: Readonly<Partial<Record<AriaState, boolean | string>>>
  readonly relations: Readonly<
    Partial<Record<'controls' | 'labelledby' | 'describedby', string>>
  >
  readonly states: Readonly<Record<string, boolean>>
  readonly hidden: boolean
  /** For a focusable part: whether it holds the tab stop. */
  readonly tabStop: boolean | undefined
}

export type InstanceOptions<O> = Partial<O> & { readonly id?: string }

export interface BehaviourInstance<
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
> {
  readonly behaviour: Behaviour<object, S, I, P, H>
  readonly id: string | undefined
  state(): S
  dispatch(intent: I, item?: number): void
  /** Runs the intent a part maps an event to, if any. */
  trigger(part: P, event: PartEvent, item?: number): void
  hold(reason: H): void
  release(reason: H): void
  held(): readonly H[]
  /** Records how many items of a part the host bound. */
  count(part: P, count: number): void
  /** Records the item that last had focus, so it keeps the tab stop. */
  focused(part: P, item: number): void
  /** The advance period in milliseconds, or 0 for a behaviour time does not move. */
  period(): number
  /** Lets time pass; a timed behaviour advances on its period while not held. */
  elapse(ms: number): void
  semantics(part: P, item?: number): PartSemantics
  attributes(part: P, item?: number): Record<string, string>
  subscribe(listener: () => void): () => void
}

// An item part scans at most this many items for the tab stop before the
// host has counted them, as during a server render.
const UNCOUNTED_SCAN = 256

export function createBehaviour<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(
  behaviour: Behaviour<O, S, I, P, H>,
  given: InstanceOptions<O> = {},
): BehaviourInstance<S, I, P, H> {
  const { id, ...rest } = given
  const options = { ...behaviour.options, ...rest } as O
  const declaredHolds = new Set<string>(behaviour.holds ?? [])
  const counts = new Map<string, number>()
  const remembered = new Map<string, number>()
  const holds = new Set<H>()
  const listeners = new Set<() => void>()
  let state = behaviour.init(options)
  let waited = 0
  const status = (): PartStatus => ({ held: holds.size > 0 })

  const context = (item: number): IntentContext<O> => ({
    item,
    options,
    count: (part) => counts.get(part) ?? 0,
  })
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const set = (next: S) => {
    if (sameState(next, state)) return
    state = next
    waited = 0
    notify()
  }
  const spec = (part: P): PartSpec<S, O, I, P> => {
    const found = behaviour.parts[part]
    if (DEV && !found)
      throw new Error(`${behaviour.name} has no part "${part}"`)
    return found
  }
  const dispatch = (intent: I, item = 0) => {
    const reducer = behaviour.intents[intent]
    if (DEV && !reducer)
      throw new Error(`${behaviour.name} has no intent "${intent}"`)
    set(reducer(state, context(item)))
  }
  const assertHold = (reason: H) => {
    if (DEV && !declaredHolds.has(reason))
      throw new Error(`${behaviour.name} does not hold for "${reason}"`)
  }
  const partId = (part: P, item: number) => {
    if (id === undefined) return undefined
    return spec(part).item ? `${id}-${part}-${item}` : `${id}-${part}`
  }
  const isCurrent = (part: P, item: number) =>
    spec(part).states?.(state, item, options, status())['current'] !== false
  const preferred = (part: P, item: number) => {
    const found = spec(part)
    const aria = found.aria?.(state, item, options, status()) ?? {}
    return (
      aria.selected === true ||
      aria.checked === true ||
      aria.pressed === true ||
      found.states?.(state, item, options, status())['current'] === true
    )
  }
  const tabStop = (part: P, item: number): boolean => {
    const known = remembered.get(part)
    if (known !== undefined) return known === item
    const limit = counts.get(part) || UNCOUNTED_SCAN
    for (let at = 0; at < limit; at++)
      if (preferred(part, at)) return at === item
    return item === 0
  }

  const period = () => Math.max(0, behaviour.advance?.every?.(options) ?? 0)

  const semantics = (part: P, item = 0): PartSemantics => {
    const found = spec(part)
    const aria: Partial<Record<AriaState, boolean | string>> = {}
    for (const [key, value] of Object.entries(
      found.aria?.(state, item, options, status()) ?? {},
    ))
      if (value !== undefined) aria[key as AriaState] = value
    const relation = (target: P | undefined) =>
      target === undefined
        ? undefined
        : partId(target, spec(target).item ? item : 0)
    const relations: Partial<
      Record<'controls' | 'labelledby' | 'describedby', string>
    > = {}
    const controls = relation(found.controls)
    const labelledby = relation(found.labelledBy)
    const describedby = relation(found.describedBy)
    if (controls) relations.controls = controls
    if (labelledby) relations.labelledby = labelledby
    if (describedby) relations.describedby = describedby
    const states = { ...found.states?.(state, item, options, status()) }
    if (part === 'Root' && declaredHolds.size > 0)
      states['held'] = holds.size > 0
    return {
      part: `${behaviour.name}.${part}`,
      id: partId(part, item),
      role: found.role,
      roleDescription: found.roleDescription,
      aria,
      relations,
      states,
      hidden: found.hidden?.(state, item, options, status()) ?? false,
      tabStop:
        found.focus === 'roving'
          ? tabStop(part, item)
          : found.focus === 'self'
            ? true
            : undefined,
    }
  }

  return {
    behaviour: behaviour as unknown as Behaviour<object, S, I, P, H>,
    id,
    state: () => state,
    dispatch,
    trigger(part, event, item = 0) {
      const advance = behaviour.advance
      if (
        advance?.on &&
        advance.on.part === part &&
        advance.on.event === event
      ) {
        if (holds.size === 0 && isCurrent(part, item))
          dispatch(advance.intent, item)
        return
      }
      const intent = spec(part).on?.[event]
      if (intent !== undefined) dispatch(intent, item)
    },
    hold(reason) {
      assertHold(reason)
      if (holds.has(reason)) return
      holds.add(reason)
      notify()
    },
    release(reason) {
      assertHold(reason)
      if (!holds.delete(reason)) return
      notify()
    },
    held: () => [...holds],
    count(part, count) {
      counts.set(part, count)
    },
    focused(part, item) {
      if (remembered.get(part) === item) return
      remembered.set(part, item)
      notify()
    },
    period,
    elapse(ms) {
      if (!behaviour.advance || period() <= 0 || holds.size > 0) return
      waited += ms
      if (waited >= period()) dispatch(behaviour.advance.intent)
    },
    semantics,
    attributes: (part, item = 0) => toAttributes(semantics(part, item)),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

// A reducer may build a fresh object with the same fields; that is no change.
function sameState(next: unknown, previous: unknown): boolean {
  if (Object.is(next, previous)) return true
  if (!isPlain(next) || !isPlain(previous)) return false
  const keys = Object.keys(next)
  if (keys.length !== Object.keys(previous).length) return false
  return keys.every((key) => Object.is(next[key], previous[key]))
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  Object.getPrototypeOf(value) === Object.prototype

// `current` false means "not the current one", which ARIA spells by leaving
// the attribute off; every other state writes "false".
const ariaValue = (
  key: AriaState,
  value: boolean | string,
): string | undefined => {
  if (value === false && key === 'current') return undefined
  return String(value)
}

/** The web attributes for a part's semantics, as a server render writes them. */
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
