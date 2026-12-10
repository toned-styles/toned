// Ported from UI SDK (https://github.com/vercel-labs/ui),
// packages/core/src/foundation/text/typeahead.ts at 98ba9fd0
// (@ui-sdk/*@0.1.0-beta.5). Copyright 2026 Vercel, Inc. Licensed under the
// Apache License, Version 2.0; see ./LICENSE-ui-sdk in this directory.
//
// Modified by Haelo Health: kept the search (createTypeahead, isTypeaheadKey;
// normalize is module-private as foldLabel). The DOM label helpers (textOf, labelOf) live in
// ../web/roving.ts, so this file stays universal. `isTypeaheadKey` takes the
// key fields rather than a DOM KeyboardEvent, so a React event or a native
// key event can pass.
import { foldText } from './match.ts'

/**
 * Comparable form of a label in the user's language: case and accents that
 * don't count there are gone, and so is surrounding space. "Éditer" matches "e".
 */
const foldLabel = (text: string): string => foldText(text).trim()

/** The fields of a key event a typeahead reads. */
export interface TypeaheadKeyEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}

/** Whether a key press types a character a typeahead should search for: one printable character, without a shortcut modifier. */
export function isTypeaheadKey(event: TypeaheadKeyEvent): boolean {
  return (
    event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
  )
}

function searchStart(current: number, query: string) {
  return query.length === 1 ? current + 1 : Math.max(current, 0)
}

/** A typeahead search: `search(key, labels, current)` gives the index to focus, or -1. */
export interface Typeahead {
  (key: string, labels: readonly string[], current: number): number
  /** Clears the query, as the timeout does. */
  reset: () => void
  /** Whether a query is in progress, so Space continues it rather than activating. */
  active: () => boolean
}

/**
 * Typeahead as the WAI-ARIA Authoring Practices describe it for menus,
 * listboxes and trees: typed characters build a query that clears after
 * `timeout` ms, and the next item whose label starts with it is the match.
 * Pressing the same character again steps through the items that start with
 * it, unless a label starts with the repeated characters, like "Llama" for
 * "ll". Case and accents fold the way the user's language folds them.
 */
export function createTypeahead(timeout = 500): Typeahead {
  let query = ''
  let lastKey = ''
  let stepping = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function reset() {
    query = ''
    lastKey = ''
    stepping = false
    clearTimeout(timer)
  }

  function scan(labels: readonly string[], prefix: string, start: number) {
    const count = labels.length
    for (let step = 0; step < count; step++) {
      const index = (((start + step) % count) + count) % count
      if (foldLabel(labels[index] ?? '').startsWith(prefix)) return index
    }
    return -1
  }

  function search(key: string, labels: readonly string[], current: number) {
    // Space only continues a query. Before one, it's the key that activates.
    if (key.length !== 1 || (key === ' ' && !query)) return -1
    clearTimeout(timer)
    timer = setTimeout(reset, timeout)
    const char = foldLabel(key) || key
    stepping = char === lastKey && (stepping || query.length === 1)
    lastKey = char
    query += char

    if (stepping) {
      const whole = scan(labels, query, Math.max(current, 0))
      return whole !== -1
        ? whole
        : scan(labels, char, searchStart(current, char))
    }
    return scan(labels, query, searchStart(current, query))
  }

  return Object.assign(search, { reset, active: () => query.length > 0 })
}
