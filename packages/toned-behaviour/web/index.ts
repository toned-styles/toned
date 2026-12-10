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
    capture = false,
  ) => {
    target.addEventListener(type, handler, capture)
    cleanups.push(() => target.removeEventListener(type, handler, capture))
  }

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
  listen(root, 'focusin', (event) => {
    const found = boundOf(event.target)
    if (found && behaviour.parts[found[1].part as P].focus === 'roving')
      instance.focused(found[1].part as P, found[1].item)
    if (holds.has('focus')) instance.hold('focus' as H)
  })
  if (holds.has('focus'))
    listen(root, 'focusout', (event) => {
      const next = (event as FocusEvent).relatedTarget
      if (!(next instanceof Node && root.contains(next)))
        instance.release('focus' as H)
    })
  if (holds.has('hover')) {
    const touch = (event: Event) =>
      (event as PointerEvent).pointerType === 'touch'
    listen(
      root,
      'pointerenter',
      (event) => touch(event) || instance.hold('hover' as H),
    )
    listen(
      root,
      'pointerleave',
      (event) => touch(event) || instance.release('hover' as H),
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

  watchIntersection(root, elements, instance, Observer, cleanups)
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

function watchIntersection<
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(
  root: HTMLElement,
  elements: Map<HTMLElement, Bound>,
  instance: BehaviourInstance<S, I, P, H>,
  Observer: typeof IntersectionObserver | null,
  cleanups: (() => void)[],
) {
  const behaviour = instance.behaviour
  const visible = [...elements].filter(
    ([, { part }]) => behaviour.parts[part as P].on?.visible,
  )
  if (visible.length > 0) {
    if (!Observer) {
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
      })
      for (const [element] of visible) observer.observe(element)
      cleanups.push(() => observer.disconnect())
    }
  }
  if (Observer && (behaviour.holds ?? []).includes('offscreen' as H)) {
    const observer = new Observer((entries) => {
      const last = entries.at(-1)
      if (!last) return
      if (last.isIntersecting) instance.release('offscreen' as H)
      else instance.hold('offscreen' as H)
    })
    observer.observe(root)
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
