/**
 * Measuring CSS values: colours in any syntax, lengths, fluid clamps, shadow
 * layers, transitions, and `var()` substitution.
 *
 * @module import/values
 */
import {
  parseColor,
  parseDuration,
  parseLength,
  type Rgba,
} from '@toned/core/nearest'
import { transform } from 'lightningcss'

import { splitList } from './css.ts'

const NOT_A_COLOR =
  /^(currentcolor|inherit|initial|unset|revert|none|auto)$|^(var|url|calc|clamp|min|max|env|[a-z-]*gradient)\(|^-?[\d.]/i

const colorCache = new Map<string, Rgba | undefined>()

/**
 * A colour in any syntax the browser reads, as RGBA; `undefined` for
 * `currentColor`, gradients and anything that is not one colour.
 */
export function measureColor(raw: string): Rgba | undefined {
  const value = raw.trim()
  if (colorCache.has(value)) return colorCache.get(value)
  let color = parseColor(value)
  if (!color && /^transparent$/i.test(value)) color = { r: 0, g: 0, b: 0, a: 0 }
  else if (!color && words(value).length === 1 && !NOT_A_COLOR.test(value))
    color = convert(value)
  colorCache.set(value, color)
  return color
}

function convert(value: string): Rgba | undefined {
  try {
    const { code } = transform({
      filename: 'value.css',
      code: Buffer.from(`a{color:${value}}`),
      minify: true,
      targets: { chrome: 60 << 16 },
    })
    const out = /^a\{color:([^;}]*)/.exec(code.toString())?.[1]
    return out && out !== value ? parseColor(out) : undefined
  } catch {
    return undefined
  }
}

/** A length in px: px and rem, which the root sets. An `em` scales with the
 * element's own font, which a page-wide reading cannot know, so it is none. */
export const toPx = (raw: string) => {
  const value = raw.trim()
  return /^-?\d*\.?\d+em$/.test(value) ? undefined : parseLength(value)
}
export const toMs = (raw: string) => parseDuration(raw.trim())

/** Words of a value at depth 0: `1px solid rgb(0 0 0 / .1)` is three. */
export function words(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = -1
  for (let i = 0; i <= value.length; i++) {
    const c = value[i]
    const space = c === undefined || (/\s/.test(c) && depth === 0)
    if (c === '(') depth++
    else if (c === ')') depth--
    if (space) {
      if (start >= 0) out.push(value.slice(start, i))
      start = -1
    } else if (start < 0) start = i
  }
  return out
}

/** A clamp's two ends in px, and the preferred value between them as written. */
export type Fluid = { min: number; preferred: string; max: number }

/** `clamp(1rem, …, 2rem)` as its two ends in px and its preferred value. */
export function measureClamp(raw: string): Fluid | undefined {
  const match = /^clamp\((.*)\)$/s.exec(raw.trim())
  if (!match) return undefined
  const parts = splitList(match[1]!)
  if (parts.length !== 3) return undefined
  const min = toPx(parts[0]!)
  const max = toPx(parts[2]!)
  const preferred = parts[1]!.trim().replace(/\s+/g, ' ')
  return min === undefined || max === undefined
    ? undefined
    : { min, preferred, max }
}

/** The units a clamp's preferred value scales with: `1rem + 2vw` is `rem vw`, `30%` is `%`. */
const scaling = (preferred: string) =>
  [...new Set(preferred.match(/%|[a-z]+(?=[^a-z(]|$)/gi) ?? [])]
    .sort()
    .join(' ')

/**
 * Whether two clamps can be one fluid token. Their ends may differ by the
 * length tolerance, but they must scale with the same thing: `30%` follows
 * the box and `30vw` the viewport, so the two never meet whatever their ends.
 * An exact import also keeps their preferred values as written.
 */
export function sameFluid(a: Fluid, b: Fluid, length: number): boolean {
  if (Math.abs(a.min - b.min) > length || Math.abs(a.max - b.max) > length)
    return false
  return length === 0
    ? a.preferred === b.preferred
    : scaling(a.preferred) === scaling(b.preferred)
}

export type ShadowLayer = { inset: boolean; lengths: number[]; color?: Rgba }

/** Box-shadow layers, or `undefined` if any part is not measurable. */
export function measureShadow(raw: string): ShadowLayer[] | undefined {
  const layers: ShadowLayer[] = []
  for (const layer of splitList(raw)) {
    const layerOut: ShadowLayer = { inset: false, lengths: [] }
    for (const word of words(layer)) {
      if (word === 'inset') layerOut.inset = true
      else {
        const px = toPx(word)
        if (px !== undefined) layerOut.lengths.push(px)
        else {
          const color = measureColor(word)
          if (!color || layerOut.color) return undefined
          layerOut.color = color
        }
      }
    }
    if (layerOut.lengths.length < 2) return undefined
    layers.push(layerOut)
  }
  return layers.length ? layers : undefined
}

export type TransitionLayer = {
  property: string
  duration?: number
  /** ms, or an expression a script drives (`calc(.3s + var(--i) * .055s)`). */
  delay?: number | string
  easing?: string
}

const EASING =
  /^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|cubic-bezier\(.*\)|steps\(.*\)|linear\(.*\))$/s

export function measureTransition(raw: string): TransitionLayer[] {
  return splitList(raw).map((layer) => {
    const out: TransitionLayer = { property: 'all' }
    const times: number[] = []
    let named = false
    let delay: string | undefined
    for (const word of words(layer)) {
      const ms = toMs(word)
      if (ms !== undefined) times.push(ms)
      else if (
        times.length &&
        (/^(calc|min|max|clamp)\(/.test(word) ||
          (word.startsWith('var(') && out.easing))
      )
        delay = word
      else if (EASING.test(word) || named) out.easing = word
      else {
        out.property = word
        named = true
      }
    }
    out.duration = times[0]
    out.delay = delay ?? times[1]
    return out
  })
}

/** Durations an `animation` shorthand or longhand names. */
export function animationDurations(raw: string): number[] {
  return splitList(raw).flatMap((layer) => {
    const ms = words(layer)
      .map(toMs)
      .find((n) => n !== undefined)
    return ms === undefined ? [] : [ms]
  })
}

const VAR_HEAD = /var\(\s*(--[\w-]+)\s*/g

/**
 * Replace each outermost `var()` in a value, with its name and its fallback
 * read to the matching parenthesis, however deeply the fallback nests.
 */
function replaceVars(
  value: string,
  replace: (whole: string, name: string, fallback?: string) => string,
): string {
  let out = ''
  let from = 0
  VAR_HEAD.lastIndex = 0
  for (let head = VAR_HEAD.exec(value); head; head = VAR_HEAD.exec(value)) {
    let depth = 1
    let comma = -1
    let at = head.index + head[0].length
    for (; at < value.length && depth; at++) {
      const char = value[at]
      if (char === '(') depth++
      else if (char === ')') depth--
      else if (char === ',' && depth === 1 && comma < 0) comma = at
    }
    // An unclosed var() is left as written.
    if (depth) break
    const whole = value.slice(head.index, at)
    const name = head[1]!
    const fallback = comma < 0 ? undefined : value.slice(comma + 1, at - 1)
    out += value.slice(from, head.index) + replace(whole, name, fallback)
    from = at
    VAR_HEAD.lastIndex = at
  }
  return out + value.slice(from)
}

/**
 * Substitute root variables. A variable the page changes elsewhere (or one it
 * never declares) stays as `var()`, and is returned in `runtime`.
 */
export function resolveVars(
  value: string,
  root: ReadonlyMap<string, string>,
  runtime: ReadonlySet<string>,
): { value: string; runtime: string[] } {
  const kept: string[] = []
  let out = value
  for (let depth = 0; depth < 8 && out.includes('var('); depth++) {
    let changed = false
    out = replaceVars(out, (whole, name, fallback) => {
      if (runtime.has(name)) {
        kept.push(name)
        if (fallback === undefined) return whole
        // The fallback is read when the page leaves the variable unset, so
        // a root variable in it is substituted as anywhere else.
        const inner = resolveVars(fallback.trim(), root, runtime)
        kept.push(...inner.runtime)
        const next = `var(${name}, ${inner.value})`
        if (next !== whole) changed = true
        return next
      }
      const own = root.get(name)
      if (own !== undefined) {
        changed = true
        return own
      }
      if (fallback !== undefined) {
        changed = true
        return fallback.trim()
      }
      kept.push(name)
      return whole
    })
    if (!changed) break
  }
  return { value: out, runtime: [...new Set(kept)] }
}

export const camel = (property: string) =>
  property.startsWith('--')
    ? property
    : property
        .replace(
          /^-(webkit|moz|ms)-/,
          (_, p: string) => `${p[0]!.toUpperCase()}${p.slice(1)}-`,
        )
        .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())

const WHOLE_VAR = /^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/
const COLOR_FUNCTIONS = /^(color-mix|light-dark)\(/

/**
 * Whether a value is a colour: a measurable colour or keyword, a variable
 * in `colors` with a colour fallback, or a colour function whose variables
 * are all colours.
 */
export function isColorValue(
  raw: string,
  colors: ReadonlySet<string>,
): boolean {
  const value = raw.trim()
  if (measureColor(value) || /^(transparent|currentColor)$/i.test(value))
    return true
  const whole = WHOLE_VAR.exec(value)
  if (whole)
    return (
      colors.has(whole[1]!) &&
      (whole[2] === undefined || isColorValue(whole[2], colors))
    )
  if (COLOR_FUNCTIONS.test(value))
    return [...value.matchAll(/var\(\s*(--[\w-]+)/g)].every((match) =>
      colors.has(match[1]!),
    )
  return false
}

/**
 * The variables the page only ever assigns colours, by every value each is
 * assigned; a root colour counts toward the others but is not returned.
 */
export function colorVariables(
  assigned: ReadonlyMap<string, readonly string[]>,
  root: ReadonlyMap<string, string>,
): ReadonlySet<string> {
  const rootColors = [...root]
    .filter(([, value]) => measureColor(value.trim()))
    .map(([name]) => name)
  const colors = new Set([...rootColors, ...assigned.keys()])
  // Drop a variable with a value that is not a colour until none changes.
  for (let changed = true; changed;) {
    changed = false
    for (const [name, values] of assigned)
      if (
        colors.has(name) &&
        !values.every((value) => isColorValue(value, colors))
      ) {
        colors.delete(name)
        changed = true
      }
  }
  return new Set([...colors].filter((name) => assigned.has(name)))
}
