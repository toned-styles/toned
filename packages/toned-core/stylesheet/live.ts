/**
 * Live styles: values that change at run time, written to the hosts that carry
 * them through the shared differential writer, without rendering a framework.
 *
 * A live style is one owner in the host ownership registry (`applyStyles.ts`),
 * attached after the part's own controller. Its values therefore survive every
 * state, media or motion write the part makes, and leaving the host removes
 * only what it wrote. A `set` that changes nothing writes nothing.
 */
import { releaseHost, setStyles } from './applyStyles.ts'

const LIVE = Symbol.for('@toned/core/live-style')

/** Style fields a live style carries. Platform style types check them where they are used. */
export type LiveStyleValues = Readonly<Record<string, unknown>>

export interface LiveStyle<T extends LiveStyleValues = LiveStyleValues> {
  readonly [LIVE]: true
  /** The current values: what a render declares and a newly attached host starts from. */
  get(): T
  /** Merge `next` into the current values and patch every attached host now; undefined removes a value. */
  set(next: Partial<T>): void
  /** Called by a binding with a committed host; returns the detachment. */
  attach(host: object): () => void
}

export function isLiveStyle(value: unknown): value is LiveStyle {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[LIVE] === true
  )
}

export function createLiveStyle<T extends LiveStyleValues>(
  initial: T,
): LiveStyle<T> {
  let current: T = Object.freeze({ ...initial })
  let output: Record<string, unknown> = { style: current }
  const hosts = new Set<object>()
  const live: LiveStyle<T> = {
    [LIVE]: true,
    get: () => current,
    set(next) {
      let changed = false
      for (const key in next)
        if (!Object.is(next[key], current[key])) {
          changed = true
          break
        }
      if (!changed) return
      // An undefined value stays as a key: the writer clears it from the host,
      // and a render declares it absent.
      current = Object.freeze({ ...current, ...next })
      output = { style: current }
      for (const host of hosts) setStyles(host, output, live)
    },
    attach(host) {
      hosts.add(host)
      setStyles(host, output, live)
      let attached = true
      return () => {
        if (!attached) return
        attached = false
        hosts.delete(host)
        releaseHost(host, live)
      }
    },
  }
  return live
}
