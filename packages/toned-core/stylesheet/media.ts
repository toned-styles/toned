// Web viewport facts read window.matchMedia (and stay inert without a window);
// native hosts use media.native.ts.

import type { TokenStyleDeclaration, TokenSystem } from '../types/index.ts'
import { isMediaCondition, supportsQuery } from '../utils/media-query.ts'

/** The part of a MediaQueryList the toggles read. */
type Query = Pick<MediaQueryList, 'matches' | 'addListener' | 'removeListener'>

export const initMedia = <S extends TokenStyleDeclaration>(
  { config }: TokenSystem<S>,
  additional: Readonly<Record<string, number>> = {},
) => {
  const w = typeof window === 'undefined' ? null : window

  const medias = Object.fromEntries(
    Object.entries({
      ...config?.breakpoints?.__breakpoints,
      ...additional,
    } as Record<string, number | string>).map(
      // A number is px; a string length passes through as-is (appending px to
      // '30rem' would produce the invalid '30rempx'); a parenthesised string is
      // a raw condition and IS the query.
      ([key, value]): [string, Query | null | undefined] => {
        const supports =
          typeof value === 'string' ? supportsQuery(value) : undefined
        // A feature query is fixed for the page's life: asked once, never
        // listened to.
        if (supports !== undefined)
          return [
            key,
            w && {
              matches: globalThis.CSS?.supports?.(supports) ?? false,
              addListener: () => {},
              removeListener: () => {},
            },
          ]
        return [
          key,
          w?.matchMedia(
            typeof value === 'number'
              ? `(min-width: ${value}px)`
              : isMediaCondition(value)
                ? value
                : `(min-width: ${value})`,
          ),
        ]
      },
    ),
  )

  const mediaEmitter = new Emitter<Partial<Record<string, boolean>>>(
    Object.fromEntries(
      Object.entries(medias).map(([key, value]) => [
        // Add @ prefix for runtime matching against @-prefixed selectors in StyleMatcher
        key.startsWith('@') ? key : `@${key}`,
        value?.matches,
      ]),
    ),
  )

  // MediaQueryLists are shared per system; listeners belong to committed
  // controllers and disappear when the last controller unmounts.
  mediaEmitter.connect = () => {
    const cleanups: Array<() => void> = []
    for (const [key, value] of Object.entries(medias)) {
      const emitterKey = key.startsWith('@') ? key : `@${key}`
      if (!value) continue
      mediaEmitter.data[emitterKey] = value.matches
      const listener = (event: { matches: boolean }) =>
        mediaEmitter.emit({ [emitterKey]: event.matches })
      value.addListener(listener)
      cleanups.push(() => value.removeListener(listener))
    }
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }

  return mediaEmitter
}

class Emitter<T extends Record<string, unknown>> {
  private listeners = new Set<(data: Partial<T>) => void>()

  data: T
  connect?: () => () => void
  private disconnect?: () => void
  constructor(data: T) {
    this.data = data
  }

  emit(data: Partial<T>) {
    Object.assign(this.data, data)

    this.listeners.forEach((cb) => {
      cb(data)
    })
  }

  sub(listener: (data: Partial<T>) => void) {
    if (this.listeners.size === 0) this.disconnect = this.connect?.()
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) {
        this.disconnect?.()
        this.disconnect = undefined
      }
    }
  }
}
