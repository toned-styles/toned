import {
  createLiveStyle,
  type LiveStyle,
  type LiveStyleValues,
} from '@toned/core/stylesheet'
import { useState } from 'react'

export type { LiveStyle, LiveStyleValues }

/**
 * A live style owned by this component: pass it to a part as `$dynamic={live}`
 * and call `live.set({ … })` from a scroll, pointer or timer callback. Each
 * set patches the attached hosts directly; nothing re-renders. `initial` is
 * read once, on mount.
 */
export function useLiveStyle<T extends LiveStyleValues>(
  initial: T,
): LiveStyle<T> {
  return useState(() => createLiveStyle(initial))[0]
}
