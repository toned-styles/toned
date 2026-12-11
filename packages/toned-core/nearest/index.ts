/**
 * The nearest token for a raw CSS value.
 *
 * One engine for every tool that turns a literal into a token: the language
 * server's code actions, `toned check --suggest`, the sketch studio's drift
 * panel and `toned import`. Each kind of value has its own distance:
 *
 * - colours: OKLab ΔE, scaled so black to white is 100; alpha is kept as the
 *   token's alpha modifier (`ink/12`), so it never counts as distance;
 * - lengths: px error at a 16px root;
 * - durations: ms error.
 *
 * A value the engine cannot measure (`auto`, `50%`, `clamp(…)`, `var(…)`) has
 * no nearest token, and the caller keeps it as it is.
 *
 * @module nearest
 */

export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

export type ValueKind = 'color' | 'length' | 'duration'

/** Token name to its CSS value, per kind. Values the engine cannot measure are skipped. */
export interface Palette {
  colors?: Readonly<Record<string, string>>
  lengths?: Readonly<Record<string, string>>
  durations?: Readonly<Record<string, string>>
}

export interface Tolerance {
  /** OKLab ΔE (black to white is 100). Default 2. */
  color: number
  /** px. Default 2. */
  length: number
  /** ms. Default 50. */
  duration: number
}

export const DEFAULT_TOLERANCE: Tolerance = {
  color: 2,
  length: 2,
  duration: 50,
}

export interface Suggestion {
  /** The token value to write, e.g. `ink`, `ink/12`, `6`, `base`. */
  token: string
  /** The token's own CSS value. */
  value: string
  distance: number
  unit: 'ΔE' | 'px' | 'ms'
  /** Whether the distance is inside the tolerance for its kind. */
  within: boolean
}

const NAMED: Record<string, Rgba> = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
}

const round = (n: number, places: number) => {
  const f = 10 ** places
  return Math.round(n * f) / f
}

export function parseColor(raw: string): Rgba | undefined {
  const value = raw.trim().toLowerCase()
  if (value in NAMED) return { ...NAMED[value]! }
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value)
  if (hex) {
    let h = hex[1]!
    if (h.length <= 4) h = [...h].map((c) => c + c).join('')
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
    return {
      r: n(0),
      g: n(2),
      b: n(4),
      a: h.length === 8 ? round(n(6) / 255, 3) : 1,
    }
  }
  const fn = /^rgba?\(([^)]*)\)$/.exec(value)
  if (!fn) return undefined
  const parts = fn[1]!
    .replace(/\//g, ' ')
    .split(/[\s,]+/)
    .filter(Boolean)
  if (parts.length < 3 || parts.length > 4) return undefined
  const channel = (p: string) =>
    p.endsWith('%') ? (parseFloat(p) / 100) * 255 : parseFloat(p)
  const alpha = (p: string | undefined) =>
    p === undefined ? 1 : p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p)
  const out = {
    r: channel(parts[0]!),
    g: channel(parts[1]!),
    b: channel(parts[2]!),
    a: alpha(parts[3]),
  }
  return Object.values(out).some(Number.isNaN) ? undefined : out
}

export function parseLength(raw: string, rootPx = 16): number | undefined {
  const value = raw.trim()
  if (value === '0') return 0
  const m = /^(-?\d*\.?\d+)(px|rem|em)$/.exec(value)
  if (!m) return undefined
  const n = parseFloat(m[1]!)
  return m[2] === 'px' ? n : n * rootPx
}

export function parseDuration(raw: string): number | undefined {
  const m = /^(\d*\.?\d+)(ms|s)$/.exec(raw.trim())
  if (!m) return undefined
  const n = parseFloat(m[1]!)
  return m[2] === 's' ? round(n * 1000, 3) : n
}

function toOklab({ r, g, b }: Rgba): [number, number, number] {
  const lin = (c: number) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/** OKLab distance between two colours' RGB, scaled so black to white is 100. Alpha is ignored. */
export function deltaE(a: Rgba, b: Rgba): number {
  const [l1, a1, b1] = toOklab(a)
  const [l2, a2, b2] = toOklab(b)
  return round(Math.hypot(l1 - l2, a1 - a2, b1 - b2) * 100, 2)
}

function best<T>(
  entries: Readonly<Record<string, string>> | undefined,
  parse: (v: string) => T | undefined,
  distance: (candidate: T) => number,
): { name: string; value: string; distance: number } | undefined {
  let found: { name: string; value: string; distance: number } | undefined
  for (const [name, value] of Object.entries(entries ?? {})) {
    const parsed = parse(value)
    if (parsed === undefined) continue
    const d = distance(parsed)
    if (!found || d < found.distance) found = { name, value, distance: d }
  }
  return found
}

/** The nearest token in `palette` for a raw CSS value of the given kind. */
export function nearest(
  palette: Palette,
  kind: ValueKind,
  raw: string,
  options: { tolerance?: Partial<Tolerance>; rootPx?: number } = {},
): Suggestion | undefined {
  const tolerance = { ...DEFAULT_TOLERANCE, ...options.tolerance }
  if (kind === 'color') {
    const target = parseColor(raw)
    if (!target) return undefined
    const hit = best(palette.colors, parseColor, (c) => deltaE(c, target))
    if (!hit) return undefined
    const pct = Math.round(target.a * 100)
    return {
      token: pct >= 100 ? hit.name : `${hit.name}/${pct}`,
      value: hit.value,
      distance: hit.distance,
      unit: 'ΔE',
      within: hit.distance <= tolerance.color,
    }
  }
  if (kind === 'length') {
    const target = parseLength(raw, options.rootPx)
    if (target === undefined) return undefined
    const hit = best(
      palette.lengths,
      (v) => parseLength(v, options.rootPx),
      (px) => Math.abs(px - target),
    )
    if (!hit) return undefined
    return {
      ...pick(hit),
      unit: 'px',
      within: hit.distance <= tolerance.length,
    }
  }
  const target = parseDuration(raw)
  if (target === undefined) return undefined
  const hit = best(palette.durations, parseDuration, (ms) =>
    Math.abs(ms - target),
  )
  if (!hit) return undefined
  return {
    ...pick(hit),
    unit: 'ms',
    within: hit.distance <= tolerance.duration,
  }
}

const pick = (hit: { name: string; value: string; distance: number }) => ({
  token: hit.name,
  value: hit.value,
  distance: round(hit.distance, 3),
})
