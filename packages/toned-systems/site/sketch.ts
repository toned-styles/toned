/**
 * From a sketch's raw CSS to site tokens.
 *
 * A sketch may style with raw values (`backgroundColor: 'rgba(30,27,25,.12)'`).
 * `sketchToTokens` maps each one to the nearest token of a site system
 * (`bgColor: 'ink/12'`), keeps what it cannot map, and reports every decision
 * with its distance. The sketch studio's drift and code panels read this.
 *
 * @module site/sketch
 */
import {
  nearest,
  type Palette,
  type Tolerance,
  type ValueKind,
} from '@toned/core/nearest'

import { STEPS } from './index.ts'

export interface SitePalette extends Required<Palette> {
  colors: Record<string, string>
  lengths: Record<string, string>
  durations: Record<string, string>
  radii: Record<string, string>
  shadows: Record<string, string>
}

/** The parts of a `defineSiteSystem` brand that hold values. */
export interface SitePaletteBrand {
  colors: readonly string[]
  radii: Readonly<Record<string, string>>
  shadows: Readonly<Record<string, string>>
  fluid: Readonly<Record<string, string>>
  durations: Readonly<Record<string, number>>
}

/**
 * The brand's values, with colours read from `--color-<name>` in `variables`
 * (the site sets them in its own CSS; in a browser, read them from the root's
 * computed style). A colour with no variable is left out.
 */
export function sitePalette(
  brand: SitePaletteBrand,
  variables: Readonly<Record<string, string>>,
): SitePalette {
  const colors: Record<string, string> = {}
  for (const name of brand.colors) {
    const value = variables[`--color-${name}`]?.trim()
    if (value) colors[name] = value
  }
  return {
    colors,
    lengths: {
      ...Object.fromEntries(
        STEPS.map((step) => [String(step), `${step / 4}rem`]),
      ),
      ...brand.fluid,
    },
    radii: { ...brand.radii, none: '0', full: '9999px' },
    shadows: { ...brand.shadows },
    durations: Object.fromEntries(
      Object.entries(brand.durations).map(([name, ms]) => [name, `${ms}ms`]),
    ),
  }
}

type Target = { prop: string; kind: ValueKind | 'radius' | 'shadow' }

/** CSS property to the site token that sets it. */
const TARGETS: Record<string, Target> = {
  color: { prop: 'textColor', kind: 'color' },
  backgroundColor: { prop: 'bgColor', kind: 'color' },
  background: { prop: 'bgColor', kind: 'color' },
  borderColor: { prop: 'borderColor', kind: 'color' },
  fill: { prop: 'svgFill', kind: 'color' },
  stroke: { prop: 'svgStroke', kind: 'color' },
  padding: { prop: 'padding', kind: 'length' },
  paddingInline: { prop: 'paddingX', kind: 'length' },
  paddingBlock: { prop: 'paddingY', kind: 'length' },
  paddingTop: { prop: 'paddingTop', kind: 'length' },
  paddingBottom: { prop: 'paddingBottom', kind: 'length' },
  paddingLeft: { prop: 'paddingLeft', kind: 'length' },
  paddingRight: { prop: 'paddingRight', kind: 'length' },
  gap: { prop: 'gap', kind: 'length' },
  rowGap: { prop: 'rowGap', kind: 'length' },
  columnGap: { prop: 'columnGap', kind: 'length' },
  width: { prop: 'width', kind: 'length' },
  height: { prop: 'height', kind: 'length' },
  minWidth: { prop: 'minWidth', kind: 'length' },
  maxWidth: { prop: 'maxWidth', kind: 'length' },
  minHeight: { prop: 'minHeight', kind: 'length' },
  maxHeight: { prop: 'maxHeight', kind: 'length' },
  borderRadius: { prop: 'radius', kind: 'radius' },
  boxShadow: { prop: 'elevation', kind: 'shadow' },
}

export interface DriftEntry {
  /** The CSS property in the sketch. */
  property: string
  raw: string
  /** The site token prop it maps to, if any. */
  tokenProp?: string
  /** The nearest token value, if one could be measured. */
  token?: string | number
  distance?: number
  unit?: 'ΔE' | 'px' | 'ms'
  /** True when the token replaced the raw value. */
  within: boolean
}

export interface SketchTokens {
  /** Token props for the values inside tolerance. */
  style: Record<string, string | number>
  /** CSS the sketch keeps raw: outside tolerance, unmeasurable, or with no token. */
  unresolved: Record<string, string>
  drift: DriftEntry[]
}

const squash = (value: string) => value.replace(/\s+/g, ' ').trim()

/** Step names are numbers in the system; everything else is a string. */
const tokenValue = (name: string) =>
  /^\d+(\.\d+)?$/.test(name) ? Number(name) : name

/** Space-separated values, keeping a function's own spaces: `0 clamp(1rem, 2vw, 2rem)`. */
function topLevelWords(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let word = ''
  for (const char of squash(value)) {
    if (char === '(') depth++
    else if (char === ')') depth--
    if (char === ' ' && depth === 0) {
      out.push(word)
      word = ''
    } else word += char
  }
  return [...out, word]
}

/**
 * A 2-, 3- or 4-value `padding` as the fewest sides and pairs that say the
 * same thing: equal top and bottom become `paddingBlock`, equal sides
 * `paddingInline`, all four equal one `padding`.
 */
export function expandPadding(value: string): Record<string, string> {
  const parts = topLevelWords(value)
  if (parts.length < 2 || parts.length > 4) return { padding: value }
  const [top, right = top, bottom = top, left = right] = parts as [
    string,
    ...string[],
  ]
  if (top === bottom && right === left)
    return top === right
      ? { padding: top }
      : { paddingBlock: top, paddingInline: right }
  const vertical: Record<string, string> =
    top === bottom
      ? { paddingBlock: top }
      : { paddingTop: top, paddingBottom: bottom }
  const horizontal: Record<string, string> =
    right === left
      ? { paddingInline: right }
      : { paddingRight: right, paddingLeft: left }
  return { ...vertical, ...horizontal }
}

const expand = (css: Readonly<Record<string, string | number>>) =>
  Object.entries(css).flatMap(([property, value]) =>
    property === 'padding' && typeof value === 'string'
      ? Object.entries(expandPadding(value))
      : [[property, value] as const],
  )

export function sketchToTokens(
  palette: SitePalette,
  css: Readonly<Record<string, string | number>>,
  options: { tolerance?: Partial<Tolerance> } = {},
): SketchTokens {
  const out: SketchTokens = { style: {}, unresolved: {}, drift: [] }
  for (const [property, value] of expand(css)) {
    const raw = String(value)
    const target = TARGETS[property]
    if (!target) {
      out.unresolved[property] = raw
      out.drift.push({ property, raw, within: false })
      continue
    }
    let entry: DriftEntry
    if (target.kind === 'shadow') {
      const name = Object.keys(palette.shadows).find(
        (key) => squash(palette.shadows[key]!) === squash(raw),
      )
      entry = name
        ? {
            property,
            raw,
            tokenProp: target.prop,
            token: name,
            distance: 0,
            within: true,
          }
        : { property, raw, tokenProp: target.prop, within: false }
    } else {
      const kind: ValueKind = target.kind === 'radius' ? 'length' : target.kind
      const pool: Palette =
        target.kind === 'radius' ? { lengths: palette.radii } : palette
      const hit = nearest(pool, kind, raw, options)
      entry = hit
        ? {
            property,
            raw,
            tokenProp: target.prop,
            token: kind === 'length' ? tokenValue(hit.token) : hit.token,
            distance: hit.distance,
            unit: hit.unit,
            within: hit.within,
          }
        : { property, raw, tokenProp: target.prop, within: false }
    }
    out.drift.push(entry)
    if (entry.within && entry.token !== undefined)
      out.style[target.prop] = entry.token
    else out.unresolved[property] = raw
  }
  return out
}

export {
  contextClass,
  isCondition,
  sketchCss,
  type SketchConditions,
  type SketchContext,
  type SketchParts,
  type SketchRules,
} from './sketch-css.ts'
