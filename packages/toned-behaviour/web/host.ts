/**
 * The web host, in pieces: a core that binds a behaviour's parts to markup
 * and writes their attributes, and the features that map browser events to
 * the kernel. `createHost` takes only the features a page uses, so a page
 * that reveals a list ships none of the keyboard, swipe or clock code.
 *
 * A host refuses a behaviour that uses a feature it was not given, naming
 * the feature, rather than leaving that part of the behaviour dead.
 *
 * @module web/host
 */
import { DEV } from '#dev'

import { moveIndex, stepFor } from '../collection/index.ts'
import {
  createBehaviour,
  type Behaviour,
  type BehaviourInstance,
  type HoldReason,
  type InstanceOptions,
  type PartEvent,
  type PartSpec,
} from '../kernel.ts'
import { toAttributes } from './attributes.ts'

/** The slice of a toned motion clock the host drives time from. */
export interface HostClock {
  now(): number
  request(callback: (time: number) => void): unknown
  cancel(handle: unknown): void
}

export interface WebEnvironment {
  /** Drives a behaviour's `every` period; `requestAnimationFrame` when unset. */
  readonly clock?: HostClock
  /** `null` for a browser without it: every `visible` part counts as seen. */
  readonly IntersectionObserver?: typeof IntersectionObserver | null
  readonly matchMedia?: ((query: string) => MediaQueryList) | null
  /** How much of a `visible` part must show, as a reveal's `rootMargin`. */
  readonly visible?: IntersectionObserverInit
  /** How much of the offscreen source must show for time to run, as a `threshold`. */
  readonly offscreen?: IntersectionObserverInit
}

export interface Attached<
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
> {
  readonly instance: BehaviourInstance<S, I, P, H>
  detach(): void
}

export interface Bound {
  readonly part: string
  readonly item: number
}

type AnyInstance = BehaviourInstance<unknown, string, string, HoldReason>

/** What a feature sees of a bound behaviour. */
export interface HostContext {
  readonly instance: AnyInstance
  readonly root: HTMLElement
  /** Every bound part element, with its part and item. */
  readonly elements: ReadonlyMap<HTMLElement, Bound>
  /** The elements of each part, by item. */
  readonly byPart: ReadonlyMap<string, readonly HTMLElement[]>
  readonly environment: WebEnvironment
  readonly matchMedia: ((query: string) => MediaQueryList) | null
  spec(part: string): PartSpec<unknown, object, string, string>
  /** Whether the behaviour declares this hold. */
  holds(reason: HoldReason): boolean
  listen(
    target: EventTarget,
    type: string,
    handler: (event: Event) => void,
    options?: boolean | AddEventListenerOptions,
  ): void
  /** The bound part an event target sits in, nearest first. */
  boundOf(target: EventTarget | null): [HTMLElement, Bound] | undefined
  /** Triggers `event` on the part a DOM event landed in. */
  trigger(event: PartEvent): (dom: Event) => void
  /** The parts that watch a hold, or the root when none does. */
  sourcesOf(reason: HoldReason): HTMLElement[]
  cleanup(release: () => void): void
}

/**
 * What a behaviour may ask of its host: `on:<event>` for a part event,
 * `hold:<reason>` for a hold, `roving` for a roving tab stop, `clock` for a
 * timed advance.
 */
export type HostNeed =
  | `on:${PartEvent}`
  | `hold:${HoldReason}`
  | 'roving'
  | 'clock'

export interface HostFeature {
  readonly name: string
  readonly serves: readonly HostNeed[]
  install(context: HostContext): void
}

export interface Host {
  attach<
    O extends object,
    S,
    I extends string,
    P extends string,
    H extends HoldReason,
  >(
    behaviour: Behaviour<O, S, I, P, H>,
    root: HTMLElement,
    options?: InstanceOptions<O>,
    environment?: WebEnvironment,
  ): Attached<S, I, P, H>
  /**
   * Binds an instance that already exists to markup, as `attach` does. The
   * React hook renders from the instance on the server and binds it on mount,
   * so both write the same attributes.
   */
  bind<S, I extends string, P extends string, H extends HoldReason>(
    instance: BehaviourInstance<S, I, P, H>,
    root: HTMLElement,
    environment?: WebEnvironment,
  ): Attached<S, I, P, H>
}

// Which feature serves each need, so a refusal can name it.
const FEATURE_OF: Record<string, string> = {
  'on:activate': 'pointer',
  'on:animationend': 'pointer',
  'on:enter': 'pointer',
  'on:leave': 'pointer',
  'on:focus': 'roving',
  roving: 'roving',
  'hold:hover': 'holds',
  'hold:focus': 'holds',
  'hold:hidden': 'holds',
  'hold:reduced-motion': 'holds',
  'on:swipe-left': 'swipe',
  'on:swipe-right': 'swipe',
  'on:visible': 'intersection',
  'hold:offscreen': 'intersection',
  clock: 'clock',
}

/** The host features an instance uses. */
export function needsOf(instance: AnyInstance): Set<HostNeed> {
  const behaviour = instance.behaviour
  const needs = new Set<HostNeed>()
  for (const spec of Object.values<PartSpec<unknown, object, string, string>>(
    behaviour.parts,
  )) {
    for (const event of Object.keys(spec.on ?? {}))
      needs.add(`on:${event as PartEvent}`)
    if (spec.focus?.kind === 'roving') needs.add('roving')
  }
  for (const reason of behaviour.holds ?? []) needs.add(`hold:${reason}`)
  if (behaviour.advance?.on) needs.add(`on:${behaviour.advance.on.event}`)
  if (instance.period() > 0) needs.add('clock')
  return needs
}

function checkFeatures(instance: AnyInstance, served: Set<string>): void {
  const missing = new Set<string>()
  for (const need of needsOf(instance))
    if (!served.has(need)) missing.add(FEATURE_OF[need] ?? need)
  if (missing.size > 0)
    throw new Error(
      `${instance.behaviour.name} needs the host features: ${[...missing].join(', ')}`,
    )
}

export function createHost(...features: HostFeature[]): Host {
  const served = new Set<string>(
    DEV ? features.flatMap((feature) => feature.serves) : [],
  )

  const bind = <S, I extends string, P extends string, H extends HoldReason>(
    instance: BehaviourInstance<S, I, P, H>,
    root: HTMLElement,
    environment: WebEnvironment = {},
  ): Attached<S, I, P, H> => {
    const any = instance as unknown as AnyInstance
    const behaviour = any.behaviour
    const name = behaviour.name
    if (DEV) checkFeatures(any, served)

    const view = root.ownerDocument.defaultView
    const matchMedia =
      environment.matchMedia === undefined
        ? (view?.matchMedia?.bind(view) ?? null)
        : environment.matchMedia
    const declared = new Set<string>(behaviour.holds ?? [])
    const cleanups: (() => void)[] = []

    root.setAttribute('data-behaviour', name)
    const elements = collect(root, name)
    const byPart = new Map<string, HTMLElement[]>()
    for (const [element, bound] of elements) {
      const list = byPart.get(bound.part) ?? []
      list[bound.item] = element
      byPart.set(bound.part, list)
    }
    for (const [part, list] of byPart)
      if (behaviour.parts[part]?.item) any.count(part, list.length)

    const written = new WeakMap<HTMLElement, Set<string>>()
    const render = () => {
      for (const [element, { part, item }] of elements) {
        const attributes = toAttributes(any.semantics(part, item))
        const previous = written.get(element) ?? new Set<string>()
        for (const key of previous)
          if (!(key in attributes)) element.removeAttribute(key)
        for (const [key, value] of Object.entries(attributes)) {
          if (key === 'data-part') continue
          if (element.getAttribute(key) !== value)
            element.setAttribute(key, value)
        }
        written.set(element, new Set(Object.keys(attributes)))
      }
    }
    render()
    cleanups.push(any.subscribe(render))

    const boundOf = (
      target: EventTarget | null,
    ): [HTMLElement, Bound] | undefined => {
      let node = target instanceof Element ? target : null
      while (node) {
        if (node instanceof HTMLElement) {
          const bound = elements.get(node)
          if (bound) return [node, bound]
        }
        if (node === root) return undefined
        node = node.parentElement
      }
      return undefined
    }
    const context: HostContext = {
      instance: any,
      root,
      elements,
      byPart,
      environment,
      matchMedia,
      spec: (part) =>
        behaviour.parts[part] as PartSpec<unknown, object, string, string>,
      holds: (reason) => declared.has(reason),
      listen(target, type, handler, options = false) {
        target.addEventListener(type, handler, options)
        cleanups.push(() => target.removeEventListener(type, handler, options))
      },
      boundOf,
      trigger: (event) => (dom) => {
        const found = boundOf(dom.target)
        if (found) any.trigger(found[1].part, event, found[1].item)
      },
      sourcesOf(reason) {
        const found = [...elements]
          .filter(([, { part }]) =>
            behaviour.parts[part]?.holds?.includes(reason),
          )
          .map(([element]) => element)
        return found.length > 0 ? found : [root]
      },
      cleanup: (release) => cleanups.push(release),
    }
    for (const feature of features) feature.install(context)

    return {
      instance,
      detach() {
        for (const cleanup of cleanups.splice(0)) cleanup()
      },
    }
  }

  return {
    attach: (behaviour, root, options = {}, environment = {}) =>
      bind(
        createBehaviour(behaviour, { id: root.id || undefined, ...options }),
        root,
        environment,
      ),
    bind,
  }
}

/** Clicks, animation ends and pointer enter and leave on parts. */
export const pointer: HostFeature = {
  name: 'pointer',
  serves: ['on:activate', 'on:animationend', 'on:enter', 'on:leave'],
  install({ root, elements, instance, spec, listen, trigger }) {
    listen(root, 'click', trigger('activate'))
    listen(root, 'animationend', trigger('animationend'))
    for (const [element, { part, item }] of elements) {
      const on = spec(part).on ?? {}
      if (on.enter)
        listen(element, 'pointerenter', () =>
          instance.trigger(part, 'enter', item),
        )
      if (on.leave)
        listen(element, 'pointerleave', () =>
          instance.trigger(part, 'leave', item),
        )
    }
  },
}

const isRtl = (root: HTMLElement) =>
  root.closest('[dir]')?.getAttribute('dir') === 'rtl'

/** Arrow keys move a roving tab stop, and focus keeps it. */
export const roving: HostFeature = {
  name: 'roving',
  serves: ['roving', 'on:focus'],
  install({ root, instance, byPart, spec, listen, boundOf }) {
    listen(root, 'keydown', (event) => {
      const found = boundOf(event.target)
      if (!found) return
      const [, { part, item }] = found
      const partSpec = spec(part)
      const focus = partSpec.focus
      if (focus?.kind !== 'roving') return
      const key = (event as KeyboardEvent).key
      const step = stepFor(key, focus.orientation ?? 'horizontal', isRtl(root))
      if (step === undefined) return
      const list = byPart.get(part) ?? []
      const next = moveIndex(item, step, list.length, true)
      event.preventDefault()
      instance.focused(part, next)
      list[next]?.focus()
      instance.trigger(part, 'focus', next)
    })
    listen(root, 'focusin', (event) => {
      const found = boundOf(event.target)
      if (found && spec(found[1].part).focus?.kind === 'roving')
        instance.focused(found[1].part, found[1].item)
    })
  },
}

/** Hover and focus within the hold's sources, a hidden tab, and reduced motion. */
export const holds: HostFeature = {
  name: 'holds',
  serves: ['hold:hover', 'hold:focus', 'hold:hidden', 'hold:reduced-motion'],
  install(context) {
    const { root, instance, listen, sourcesOf, matchMedia } = context
    const within = (sources: HTMLElement[], node: unknown) =>
      node instanceof Node && sources.some((source) => source.contains(node))
    if (context.holds('focus')) {
      const sources = sourcesOf('focus')
      listen(root, 'focusin', (event) => {
        if (within(sources, event.target)) instance.hold('focus')
      })
      listen(root, 'focusout', (event) => {
        if (!within(sources, (event as FocusEvent).relatedTarget))
          instance.release('focus')
      })
    }
    if (context.holds('hover')) {
      const touch = (event: Event) =>
        (event as PointerEvent).pointerType === 'touch'
      const inside = new Set<HTMLElement>()
      for (const source of sourcesOf('hover')) {
        listen(source, 'pointerenter', (event) => {
          if (touch(event)) return
          inside.add(source)
          instance.hold('hover')
        })
        listen(source, 'pointerleave', (event) => {
          if (touch(event)) return
          inside.delete(source)
          if (inside.size === 0) instance.release('hover')
        })
      }
    }
    if (context.holds('hidden')) {
      const document = root.ownerDocument
      const sync = () =>
        document.hidden ? instance.hold('hidden') : instance.release('hidden')
      sync()
      listen(document, 'visibilitychange', sync)
    }
    if (context.holds('reduced-motion') && matchMedia) {
      const query = matchMedia('(prefers-reduced-motion: reduce)')
      const sync = () =>
        query.matches
          ? instance.hold('reduced-motion')
          : instance.release('reduced-motion')
      sync()
      listen(query, 'change', sync)
    }
  },
}

// A swipe moves at least this far, and mostly sideways.
const SWIPE_DISTANCE = 50
const SWIPE_SLOPE = 1.4

/** A sideways touch swipe, read without holding back a scroll. */
export const swipe: HostFeature = {
  name: 'swipe',
  serves: ['on:swipe-left', 'on:swipe-right'],
  install({ root, byPart, spec, listen, trigger }) {
    const swipes = [...byPart.keys()].some((part) => {
      const on = spec(part).on ?? {}
      return on['swipe-left'] !== undefined || on['swipe-right'] !== undefined
    })
    if (!swipes) return
    const passive = { passive: true }
    let start: { x: number; y: number } | undefined
    listen(
      root,
      'touchstart',
      (event) => {
        const touch = (event as TouchEvent).touches[0]
        start = touch ? { x: touch.clientX, y: touch.clientY } : undefined
      },
      passive,
    )
    listen(
      root,
      'touchend',
      (event) => {
        const touch = (event as TouchEvent).changedTouches[0]
        const from = start
        start = undefined
        if (!from || !touch) return
        const dx = touch.clientX - from.x
        const dy = touch.clientY - from.y
        if (Math.abs(dx) <= SWIPE_DISTANCE) return
        if (Math.abs(dx) <= SWIPE_SLOPE * Math.abs(dy)) return
        trigger(dx < 0 ? 'swipe-left' : 'swipe-right')(event)
      },
      passive,
    )
  },
}

/**
 * A part coming into view, and the offscreen hold. Under reduced motion, or
 * without IntersectionObserver, every `visible` part counts as seen at once.
 */
export const intersection: HostFeature = {
  name: 'intersection',
  serves: ['on:visible', 'hold:offscreen'],
  install(context) {
    const { root, elements, instance, environment, spec, matchMedia } = context
    const view = root.ownerDocument.defaultView
    const Observer =
      environment.IntersectionObserver === undefined
        ? (view?.IntersectionObserver ?? null)
        : environment.IntersectionObserver
    const reduced =
      matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const visible = [...elements].filter(
      ([, { part }]) => spec(part).on?.visible,
    )
    if (visible.length > 0) {
      if (!Observer || reduced) {
        for (const [, { part, item }] of visible)
          instance.trigger(part, 'visible', item)
      } else {
        const observer = new Observer((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue
            const bound = elements.get(entry.target as HTMLElement)
            observer.unobserve(entry.target)
            if (bound) instance.trigger(bound.part, 'visible', bound.item)
          }
        }, environment.visible)
        for (const [element] of visible) observer.observe(element)
        context.cleanup(() => observer.disconnect())
      }
    }
    if (Observer && context.holds('offscreen')) {
      const showing = new Set<Element>()
      const observer = new Observer((entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) showing.add(entry.target)
          else showing.delete(entry.target)
        if (showing.size > 0) instance.release('offscreen')
        else instance.hold('offscreen')
      }, environment.offscreen)
      for (const source of context.sourcesOf('offscreen'))
        observer.observe(source)
      context.cleanup(() => observer.disconnect())
    }
  },
}

const browserClock: HostClock = {
  now: () => performance.now(),
  request: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => cancelAnimationFrame(handle as number),
}

/** Feeds frame time to `elapse` while the behaviour is not held. */
export const clock: HostFeature = {
  name: 'clock',
  serves: ['clock'],
  install({ instance, environment, cleanup }) {
    if (instance.period() <= 0) return
    const source = environment.clock ?? browserClock
    let handle: unknown
    let running = false
    let last = 0
    const tick = (time: number) => {
      instance.elapse(time - last)
      last = time
      handle = source.request(tick)
    }
    const start = () => {
      if (running) return
      running = true
      last = source.now()
      handle = source.request(tick)
    }
    const stop = () => {
      if (!running) return
      running = false
      source.cancel(handle)
    }
    const sync = () => (instance.held().length > 0 ? stop() : start())
    sync()
    const unsubscribe = instance.subscribe(sync)
    cleanup(() => {
      unsubscribe()
      stop()
    })
  },
}

/** The parts under `root` that belong to it, skipping nested behaviours of the same name. */
function collect(root: HTMLElement, name: string): Map<HTMLElement, Bound> {
  const prefix = `${name}.`
  const found = new Map<HTMLElement, Bound>()
  const counters = new Map<string, number>()
  const candidates = [
    root,
    ...root.querySelectorAll<HTMLElement>(`[data-part^="${prefix}"]`),
  ]
  for (const element of candidates) {
    const value = element.getAttribute('data-part')
    if (!value?.startsWith(prefix)) continue
    if (element !== root && nestedOwner(element, root, name)) continue
    const part = value.slice(prefix.length)
    const item = counters.get(part) ?? 0
    counters.set(part, item + 1)
    found.set(element, { part, item })
  }
  return found
}

function nestedOwner(
  element: HTMLElement,
  root: HTMLElement,
  name: string,
): boolean {
  let node = element.parentElement
  while (node && node !== root) {
    if (node.getAttribute('data-behaviour') === name) return true
    node = node.parentElement
  }
  return false
}
