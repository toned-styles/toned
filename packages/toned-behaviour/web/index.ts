/**
 * The web host: binds a behaviour to markup already on the page.
 *
 * The server renders every part with `data-part="<behaviour>.<Part>"` and the
 * content a reader needs without JavaScript. `attach` finds those parts under
 * a root, writes the behaviour's starting state over them, and maps clicks,
 * keys, focus, pointer, animation, visibility and intersection to the
 * kernel's intents and holds. `detach` releases all of it.
 *
 * @module web
 */
import { moveIndex, stepFor } from '../collection/index.ts'
import {
  createBehaviour,
  type Behaviour,
  type BehaviourInstance,
  type HoldReason,
  type InstanceOptions,
  type PartEvent,
} from '../kernel.ts'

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

// A swipe moves at least this far, and mostly sideways.
const SWIPE_DISTANCE = 50
const SWIPE_SLOPE = 1.4

export interface Attached<
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
> {
  readonly instance: BehaviourInstance<S, I, P, H>
  detach(): void
}

interface Bound {
  readonly part: string
  readonly item: number
}

const browserClock: HostClock = {
  now: () => performance.now(),
  request: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => cancelAnimationFrame(handle as number),
}

export function attach<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(
  behaviour: Behaviour<O, S, I, P, H>,
  root: HTMLElement,
  options: InstanceOptions<O> = {},
  environment: WebEnvironment = {},
): Attached<S, I, P, H> {
  const instance = createBehaviour(behaviour, {
    id: root.id || undefined,
    ...options,
  })
  return bind(instance, root, environment)
}

/**
 * Binds an instance that already exists to markup, as `attach` does. The
 * React hook renders from the instance on the server and binds it on mount,
 * so both write the same attributes.
 */
export function bind<
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(
  instance: BehaviourInstance<S, I, P, H>,
  root: HTMLElement,
  environment: WebEnvironment = {},
): Attached<S, I, P, H> {
  const behaviour = instance.behaviour
  const name = behaviour.name
  const view = root.ownerDocument.defaultView
  const Observer =
    environment.IntersectionObserver === undefined
      ? (view?.IntersectionObserver ?? null)
      : environment.IntersectionObserver
  const matchMedia =
    environment.matchMedia === undefined
      ? (view?.matchMedia?.bind(view) ?? null)
      : environment.matchMedia
  const holds = new Set<string>(behaviour.holds ?? [])
  const cleanups: (() => void)[] = []
  const listen = (
    target: EventTarget,
    type: string,
    handler: (event: Event) => void,
    options: boolean | AddEventListenerOptions = false,
  ) => {
    target.addEventListener(type, handler, options)
    cleanups.push(() => target.removeEventListener(type, handler, options))
  }
  // A swipe only reads touches, so it never holds back a scroll.
  const passive = { passive: true }

  root.setAttribute('data-behaviour', name)
  const elements = collect(root, name)
  const byPart = new Map<string, HTMLElement[]>()
  for (const [element, bound] of elements) {
    const list = byPart.get(bound.part) ?? []
    list[bound.item] = element
    byPart.set(bound.part, list)
  }
  for (const [part, list] of byPart)
    if (behaviour.parts[part as P]?.item) instance.count(part as P, list.length)

  const written = new WeakMap<HTMLElement, Set<string>>()
  const render = () => {
    for (const [element, { part, item }] of elements) {
      const attributes = instance.attributes(part as P, item)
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
  cleanups.push(instance.subscribe(render))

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
  const trigger = (event: PartEvent) => (dom: Event) => {
    const found = boundOf(dom.target)
    if (found) instance.trigger(found[1].part as P, event, found[1].item)
  }

  listen(root, 'click', trigger('activate'))
  listen(root, 'animationend', trigger('animationend'))
  listen(root, 'keydown', (event) => {
    const found = boundOf(event.target)
    if (!found) return
    const [, { part, item }] = found
    const spec = behaviour.parts[part as P]
    if (spec.focus !== 'roving') return
    const key = (event as KeyboardEvent).key
    const step = stepFor(key, spec.orientation ?? 'horizontal', isRtl(root))
    if (step === undefined) return
    const list = byPart.get(part) ?? []
    const next = moveIndex(item, step, list.length, true)
    event.preventDefault()
    instance.focused(part as P, next)
    list[next]?.focus()
    instance.trigger(part as P, 'focus', next)
  })
  const sourcesOf = (reason: HoldReason): HTMLElement[] => {
    const found = [...elements]
      .filter(([, { part }]) =>
        behaviour.parts[part as P].holds?.includes(reason),
      )
      .map(([element]) => element)
    return found.length > 0 ? found : [root]
  }
  const within = (sources: HTMLElement[], node: unknown) =>
    node instanceof Node && sources.some((source) => source.contains(node))

  const focusSources = sourcesOf('focus')
  listen(root, 'focusin', (event) => {
    const found = boundOf(event.target)
    if (found && behaviour.parts[found[1].part as P].focus === 'roving')
      instance.focused(found[1].part as P, found[1].item)
    if (holds.has('focus') && within(focusSources, event.target))
      instance.hold('focus' as H)
  })
  if (holds.has('focus'))
    listen(root, 'focusout', (event) => {
      if (!within(focusSources, (event as FocusEvent).relatedTarget))
        instance.release('focus' as H)
    })
  if (holds.has('hover')) {
    const touch = (event: Event) =>
      (event as PointerEvent).pointerType === 'touch'
    const inside = new Set<HTMLElement>()
    for (const source of sourcesOf('hover')) {
      listen(source, 'pointerenter', (event) => {
        if (touch(event)) return
        inside.add(source)
        instance.hold('hover' as H)
      })
      listen(source, 'pointerleave', (event) => {
        if (touch(event)) return
        inside.delete(source)
        if (inside.size === 0) instance.release('hover' as H)
      })
    }
  }
  const swipes = [...byPart.keys()].some((part) => {
    const on = behaviour.parts[part as P]?.on ?? {}
    return on['swipe-left'] !== undefined || on['swipe-right'] !== undefined
  })
  if (swipes) {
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
  }
  for (const [element, { part, item }] of elements) {
    const on = behaviour.parts[part as P].on ?? {}
    if (on.enter)
      listen(element, 'pointerenter', () =>
        instance.trigger(part as P, 'enter', item),
      )
    if (on.leave)
      listen(element, 'pointerleave', () =>
        instance.trigger(part as P, 'leave', item),
      )
  }
  if (holds.has('hidden')) {
    const document = root.ownerDocument
    const sync = () =>
      document.hidden
        ? instance.hold('hidden' as H)
        : instance.release('hidden' as H)
    sync()
    listen(document, 'visibilitychange', sync)
  }
  if (holds.has('reduced-motion') && matchMedia) {
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () =>
      query.matches
        ? instance.hold('reduced-motion' as H)
        : instance.release('reduced-motion' as H)
    sync()
    listen(query, 'change', sync)
  }

  const reduced =
    matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  watchIntersection(elements, instance, {
    Observer,
    reduced,
    visible: environment.visible,
    offscreen: environment.offscreen,
    offscreenSources: sourcesOf('offscreen'),
    cleanups,
  })
  if (instance.period() > 0)
    cleanups.push(runClock(instance, environment.clock ?? browserClock))

  return {
    instance,
    detach() {
      for (const cleanup of cleanups.splice(0)) cleanup()
    },
  }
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

const isRtl = (root: HTMLElement) =>
  root.closest('[dir]')?.getAttribute('dir') === 'rtl'

interface IntersectionSetup {
  readonly Observer: typeof IntersectionObserver | null
  /** Under reduced motion every `visible` part counts as seen at once. */
  readonly reduced: boolean
  readonly visible: IntersectionObserverInit | undefined
  readonly offscreen: IntersectionObserverInit | undefined
  readonly offscreenSources: readonly HTMLElement[]
  readonly cleanups: (() => void)[]
}

function watchIntersection<
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(
  elements: Map<HTMLElement, Bound>,
  instance: BehaviourInstance<S, I, P, H>,
  setup: IntersectionSetup,
) {
  const { Observer, cleanups } = setup
  const behaviour = instance.behaviour
  const visible = [...elements].filter(
    ([, { part }]) => behaviour.parts[part as P].on?.visible,
  )
  if (visible.length > 0) {
    if (!Observer || setup.reduced) {
      for (const [, { part, item }] of visible)
        instance.trigger(part as P, 'visible', item)
    } else {
      const observer = new Observer((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const bound = elements.get(entry.target as HTMLElement)
          observer.unobserve(entry.target)
          if (bound) instance.trigger(bound.part as P, 'visible', bound.item)
        }
      }, setup.visible)
      for (const [element] of visible) observer.observe(element)
      cleanups.push(() => observer.disconnect())
    }
  }
  if (Observer && (behaviour.holds ?? []).includes('offscreen' as H)) {
    const showing = new Set<Element>()
    const observer = new Observer((entries) => {
      for (const entry of entries)
        if (entry.isIntersecting) showing.add(entry.target)
        else showing.delete(entry.target)
      if (showing.size > 0) instance.release('offscreen' as H)
      else instance.hold('offscreen' as H)
    }, setup.offscreen)
    for (const source of setup.offscreenSources) observer.observe(source)
    cleanups.push(() => observer.disconnect())
  }
}

/** Feeds frame time to `elapse` while the behaviour is not held. */
function runClock<S, I extends string, P extends string, H extends HoldReason>(
  instance: BehaviourInstance<S, I, P, H>,
  clock: HostClock,
): () => void {
  let handle: unknown
  let running = false
  let last = 0
  const tick = (time: number) => {
    instance.elapse(time - last)
    last = time
    handle = clock.request(tick)
  }
  const start = () => {
    if (running) return
    running = true
    last = clock.now()
    handle = clock.request(tick)
  }
  const stop = () => {
    if (!running) return
    running = false
    clock.cancel(handle)
  }
  const sync = () => (instance.held().length > 0 ? stop() : start())
  sync()
  const unsubscribe = instance.subscribe(sync)
  return () => {
    unsubscribe()
    stop()
  }
}
