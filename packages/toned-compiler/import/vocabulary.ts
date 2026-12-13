import { defineAnimations } from '@toned/core'
/**
 * The vocabulary: the fewest tokens that cover a page's values within
 * tolerance, and the outcome of each declaration against it.
 *
 * Without a system, values cluster greedily, most frequent first: colours
 * within OKLab ΔE 2 (alpha apart, in 5% steps), lengths onto the 4px step
 * scale within 2px or into fluid clamps, radii and shadow layers within 2px,
 * durations within 50 ms. With a system, the same classifier runs against the
 * system's vocabulary and anything outside tolerance is drift: raw, with the
 * nearest token and its distance. No token is ever added to a given system.
 *
 * @module import/vocabulary
 */
import {
  DEFAULT_TOLERANCE,
  deltaE,
  parseLength,
  type Rgba,
  type Tolerance,
} from '@toned/core/nearest'
import { defineSiteSystem, NEGATIVE_STEPS, STEPS } from '@toned/systems/site'
import { expandPadding } from '@toned/systems/site/sketch'

import { ANIMATION_LONGHANDS } from './animations.ts'
import { splitList } from './css.ts'
import {
  animationDurations,
  measureClamp,
  sameFluid,
  measureColor,
  measureShadow,
  measureTransition,
  toMs,
  toPx,
  words,
  type ShadowLayer,
} from './values.ts'

export type TypeRole = {
  /** `font: inherit` (or another CSS-wide keyword) under the role's own
   * fields: every longhand the rule does not set keeps that keyword. */
  font?: string
  fontFamily?: string
  fontSize: string
  lineHeight?: string
  letterSpacing?: string
}

/** Plain data, the shape `vocabulary.ts` is written in and `--system` is read in. */
export interface Vocabulary {
  /** Colour name to its opaque value. Alpha is a suffix (`ink/12`), not a token. */
  colors: Record<string, string>
  /** The alpha steps the page uses, in percent. */
  alphas: number[]
  fonts: Record<string, string>
  type: Record<string, TypeRole>
  radii: Record<string, string>
  shadows: Record<string, string>
  /** Material name to its backdrop filter. */
  materials: Record<string, string>
  widths: Record<string, string>
  fluid: Record<string, string>
  ease: string
  durations: Record<string, number>
  /**
   * Properties with no site token, each with the exact values the brand
   * allows: `defineSiteSystem`'s `properties`.
   */
  properties?: Record<string, string[]>
  /**
   * Space steps the shared scale lacks, for lengths no step is within
   * tolerance of: `defineSiteSystem`'s `steps`. Negative ones are margins.
   */
  steps?: number[]
  /**
   * Named gradients and images, `defineSiteSystem`'s `backgrounds`: `bg`
   * names a `background` shorthand, `bgImage` a `background-image`.
   */
  backgrounds?: Record<string, string>
  /**
   * Named transitions no site group fits, each layer exact:
   * `defineSiteSystem`'s `transitions`.
   */
  transitions?: Record<string, BrandTransitionLayer[]>
  /** Border rules beyond the 1px solid hairline: `defineSiteSystem`'s `rules`. */
  rules?: Record<string, string>
  /**
   * Exact lengths no step can say (`100svh`, `72%`, `calc(…)`), as written:
   * `defineSiteSystem`'s `sizes`, static values of every space token.
   */
  sizes?: string[]
  /**
   * Values a script drives, by the site token they extend
   * (`opacity: ['calc(1 - var(--p) * 1.6)']`): `defineSiteSystem`'s `values`.
   */
  values?: Record<string, string[]>
  /** How far a value may sit from its token; zero keeps every value exact. */
  tolerance?: Tolerance
}

/** One layer of a brand transition, as `defineSiteSystem` takes it. */
export interface BrandTransitionLayer {
  property: string
  duration: number
  easing?: string
  delay?: number | string
}

/** A transition's layers, the easing kept only where it is not the brand ease. */
const brandLayers = (value: string, ease: string): BrandTransitionLayer[] =>
  measureTransition(value).map((layer) => {
    const easing = layer.easing ?? 'ease'
    return {
      property: layer.property,
      duration: layer.duration ?? 0,
      ...(squash(easing) === squash(ease) ? {} : { easing }),
      ...(layer.delay ? { delay: layer.delay } : {}),
    }
  })

/** The site group a transition is, when one duration, no delay and the brand ease fit. */
const siteGroup = (layers: BrandTransitionLayer[]): string | undefined => {
  const set = layers
    .map((layer) => layer.property)
    .sort()
    .join(',')
  const group = Object.keys(TRANSITIONS).find((key) => TRANSITIONS[key] === set)
  return group &&
    new Set(layers.map((layer) => layer.duration)).size === 1 &&
    layers.every((layer) => !layer.delay && !layer.easing)
    ? group
    : undefined
}

const sameLayers = (a: BrandTransitionLayer[], b: BrandTransitionLayer[]) =>
  JSON.stringify(a) === JSON.stringify(b)

/** The site system with an empty brand: its token names and shared values. */
const PROBE = defineSiteSystem({
  id: 'probe',
  colors: [],
  fonts: [],
  type: {},
  radii: {},
  shadows: {},
  materials: {},
  widths: {},
  fluid: {},
  grids: {},
  ease: 'ease',
  durations: { base: 0 },
  animations: defineAnimations({}),
})

/** The site system's token names: a brand may not declare these as properties. */
const SITE_TOKENS: ReadonlySet<string> = new Set(Object.keys(PROBE.tokens))

/** The literal values a site token enumerates, as CSS writes them. */
const siteValues = (name: string): string[] =>
  (
    (
      PROBE.tokens as unknown as Record<string, { values?: readonly unknown[] }>
    )[name]?.values ?? []
  ).flatMap((value) =>
    typeof value === 'string' || typeof value === 'number'
      ? [String(value)]
      : [],
  )

/** One declaration's value, after root variables are substituted. */
export interface Use {
  id: number
  /** camelCase, or a custom property as written. */
  property: string
  value: string
  /** Declarations sharing a rule share a type role. */
  rule: number
  /** Variables the value still reads at runtime. */
  runtime?: string[]
}

export type Outcome =
  | {
      kind: 'token'
      prop: string
      token: string
      distance?: number
      unit?: 'ΔE' | 'px' | 'ms'
    }
  | { kind: 'raw'; reason: string }
  | { kind: 'structural'; reason: string }
  /** Written into a brand definition (an animation's timing); no key. */
  | { kind: 'carried'; reason: string }

const T = DEFAULT_TOLERANCE

/** Paint properties and the site prop each sets. */
const PAINT: Record<string, string> = {
  color: 'textColor',
  backgroundColor: 'bgColor',
  background: 'bgColor',
  borderColor: 'borderColor',
  borderTopColor: 'borderTopColor',
  borderBottomColor: 'borderBottomColor',
  fill: 'svgFill',
  stroke: 'svgStroke',
}
/** The site's background tokens, by the property a page wrote. */
const BACKGROUNDS: Record<string, string> = {
  background: 'bg',
  backgroundImage: 'bgImage',
}
const isImage = (value: string) => /gradient\(|url\(/.test(value)
/** Background layer words: a position, size, repeat or attachment. */
const LAYER =
  /(^|\s)(center|top|bottom|left|right|contain|cover|no-repeat|repeat|repeat-x|repeat-y|space|round|fixed|scroll|local)(\s|$)|\//
/**
 * A value the site's background tokens name: an image or gradient, or a
 * `background` shorthand that sets a layer's position, size or repeat.
 */
const isBackground = (property: string, value: string) =>
  Boolean(BACKGROUNDS[property]) &&
  (isImage(value) || (property === 'background' && LAYER.test(value)))
/**
 * The site token a whole value a script drives extends, by property. Lengths
 * become sizes and transitions brand transitions instead.
 */
const DRIVEN = (property: string): string | undefined =>
  property === 'background'
    ? 'bg'
    : (PAINT[property] ??
      (
        {
          opacity: 'opacity',
          borderRadius: 'radius',
          animationDelay: 'delay',
          animationDuration: 'duration',
        } as Record<string, string>
      )[property] ??
      (KEYWORDS[property] && !MULTI_FIELD.has(property) ? property : undefined))
/** Times the page writes as CSS: each is a literal value of its motion token. */
const TIMES = new Set(['animationDelay', 'animationDuration'])
/** Keyword tokens that set more than one field: a literal would set them all. */
const MULTI_FIELD = new Set(['flexDirection', 'listStyle'])
/** CSS colours every paint takes; SVG paints also take `none`. */
const COLOR_KEYWORDS = new Set(['transparent', 'currentColor', 'inherit'])
const SVG_PAINTS = new Set(['fill', 'stroke'])

const BORDERS: Record<string, string> = {
  border: 'borderWidth',
  borderTop: 'borderTopWidth',
  borderBottom: 'borderBottomWidth',
}
/** The colour token each border shorthand sets beside its rule. */
const BORDER_COLORS: Record<string, string> = {
  border: 'borderColor',
  borderTop: 'borderTopColor',
  borderBottom: 'borderBottomColor',
}
/** A two-value space property and the site props for its two sides. */
const PAIRS: Record<string, [string, string]> = {
  gap: ['rowGap', 'columnGap'],
  paddingBlock: ['paddingTop', 'paddingBottom'],
  paddingInline: ['paddingLeft', 'paddingRight'],
}
/** A border shorthand's width and style, and its colour as written. */
const borderParts = (value: string) => {
  const parts = words(value)
  return {
    width: parts.find((part) => toPx(part) !== undefined),
    style: parts.find((part) => /^(solid|dashed|dotted|double)$/.test(part)),
    color: parts.find(
      (part) => COLOR_KEYWORDS.has(part) || measureColor(part) !== undefined,
    ),
  }
}
/** Border width longhands: a width alone keeps the style the part has. */
const WIDTHS = new Set(['borderWidth', 'borderTopWidth', 'borderBottomWidth'])
/** A width-only border rule's site name and width, or none. */
const widthRule = (value: string) => {
  const px = words(value).length === 1 ? toPx(value) : undefined
  return px === undefined
    ? undefined
    : { name: `width-px${measuredName(px)}`, width: value.trim() }
}
/** A border rule's site name: `thin` is 1px solid; others are brand rules. */
const ruleName = (px: number, style: string) =>
  px === 1 && style === 'solid'
    ? 'thin'
    : `${style === 'solid' ? '' : `${style}-`}px${measuredName(px)}`
const SPACE: Record<string, string> = {
  padding: 'padding',
  paddingInline: 'paddingX',
  paddingBlock: 'paddingY',
  paddingTop: 'paddingTop',
  paddingBottom: 'paddingBottom',
  paddingLeft: 'paddingLeft',
  paddingRight: 'paddingRight',
  gap: 'gap',
  rowGap: 'rowGap',
  columnGap: 'columnGap',
  width: 'width',
  height: 'height',
  minWidth: 'minWidth',
  minHeight: 'minHeight',
  maxWidth: 'maxWidth',
  maxHeight: 'maxHeight',
}
/** Margin properties and the site prop each sets. */
const MARGIN: Record<string, string> = {
  margin: 'margin',
  marginInline: 'marginX',
  marginBlock: 'marginY',
  marginTop: 'marginTop',
  marginBottom: 'marginBottom',
  marginLeft: 'marginLeft',
  marginRight: 'marginRight',
}
const OFFSETS = new Set(['top', 'left', 'right', 'bottom'])
/**
 * The site props a space step writes to: the scale holds numbers, so a step
 * there is a number, never the string of one, which the site would pass
 * through as a unitless length.
 */
export const STEP_PROPS: ReadonlySet<string> = new Set([
  ...Object.values(SPACE),
  ...Object.values(MARGIN),
  ...OFFSETS,
])
const TYPE_PROPS = new Set([
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'fontFamily',
  'font',
])

/** Site keyword props: property to the values the system enumerates. */
const KEYWORDS: Record<string, readonly string[]> = {
  ...Object.fromEntries(
    [
      'display',
      'position',
      'overflow',
      'overflowX',
      'overflowY',
      'flexWrap',
      'flexGrow',
      'flexShrink',
      'flex',
      'justifyContent',
      'justifyItems',
      'justifySelf',
      'alignContent',
      'alignItems',
      'alignSelf',
      'placeItems',
      'placeSelf',
      'zIndex',
      'cursor',
      'pointerEvents',
      'objectFit',
      'textAlign',
      'listStyle',
      'fontStyle',
    ].map((name) => [name, siteValues(name)]),
  ),
  flexDirection: ['column', 'column-reverse', 'row', 'row-reverse'],
}
const CSS_WIDE = /^(inherit|initial|unset|revert|revert-layer)$/

/** Keyword props whose site token takes any string. */
const FREE = new Set(['aspectRatio', 'objectPosition'])
const WEIGHTS: Record<string, string> = {
  '400': 'normal',
  normal: 'normal',
  '500': 'medium',
  '600': 'semibold',
  '700': 'bold',
  bold: 'bold',
}
/** The site's transition groups, as property sets. */
const TRANSITIONS: Record<string, string> = {
  colors: 'background-color,border-color,color',
  opacity: 'opacity',
  transform: 'transform',
  shadow: 'box-shadow',
  all: 'background-color,border-color,box-shadow,color,opacity,transform',
}

const squash = (value: string) => value.replace(/\s+/g, ' ').trim()
const hex = ({ r, g, b }: Rgba) =>
  `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
/**
 * An alpha in percent: the nearest 5% step the shared scale has, or, at zero
 * colour tolerance, the page's own value to a tenth of a percent.
 */
const alphaStep = (a: number, exact = false) =>
  exact ? Math.round(a * 1000) / 10 : Math.round(a * 20) * 5

const tally = <K>(items: K[]) => {
  const counts = new Map<K, number>()
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

/** Greedy clustering: each value joins the first seed within tolerance. */
function cluster<V>(
  values: [string, number][],
  measure: (raw: string) => V | undefined,
  close: (a: V, b: V) => boolean,
  seeds: [string, string][] = [],
): { name?: string; seed: string; measured: V; members: string[] }[] {
  const clusters: {
    name?: string
    seed: string
    measured: V
    members: string[]
  }[] = []
  const place = (raw: string, name?: string) => {
    const measured = measure(raw)
    if (measured === undefined) return
    const hit = clusters.find((c) => close(c.measured, measured))
    if (hit) {
      hit.members.push(raw)
      if (name && !hit.name) hit.name = name
    } else clusters.push({ name, seed: raw, measured, members: [raw] })
  }
  for (const [name, raw] of seeds) place(raw, name)
  for (const [raw] of values) place(raw)
  return clusters
}

const colorOf = (use: Use): string | undefined => {
  if (PAINT[use.property]) return use.value
  if (BORDERS[use.property] || use.property === 'borderTop')
    return words(use.value).find((word) => measureColor(word))
  return undefined
}

const nameOf = (name: string) =>
  name
    .replace(/^--/, '')
    .replace(/^(color|font)-/, '')
    .replace(/[^a-zA-Z0-9-]/g, '-')

/** The font tuples per rule: the candidates for type roles. */
function typeTuples(uses: Use[]) {
  const byRule = new Map<number, Partial<TypeRole>>()
  for (const use of uses) {
    if (!TYPE_PROPS.has(use.property)) continue
    const tuple = byRule.get(use.rule) ?? {}
    if (use.property === 'font' && CSS_WIDE.test(use.value.trim())) {
      // The keyword resets every longhand before it; later ones override it.
      byRule.set(use.rule, { font: use.value.trim() })
      continue
    }
    if (use.property === 'font') {
      // A shorthand sets every font longhand again, an earlier keyword's
      // too; letter spacing is not one of them.
      const { letterSpacing } = tuple
      byRule.set(use.rule, {
        ...(letterSpacing ? { letterSpacing } : {}),
        ...parseFont(use.value),
      })
      continue
    } else tuple[use.property as keyof TypeRole] = squash(use.value)
    byRule.set(use.rule, tuple)
  }
  return byRule
}

/** `600 1rem/1.4 var(--sans)` as its parts. */
function parseFont(value: string): Partial<TypeRole> {
  const parts = words(value)
  const index = parts.findIndex((word) => {
    const [size] = word.split('/')
    return sizeKey(size!) !== undefined
  })
  if (index < 0) return {}
  const [fontSize, lineHeight] = parts[index]!.split('/')
  return {
    fontSize,
    ...(lineHeight ? { lineHeight } : {}),
    fontFamily: parts.slice(index + 1).join(' ') || undefined,
  }
}

/** A font size as px, to order and key roles only: an `em` reads as if at
 * the root, and the role keeps the size as written. */
const sizeKey = (size: string): number | undefined => {
  const px = parseLength(size.trim())
  if (px !== undefined) return Math.round(px)
  const fluid = measureClamp(size)
  return fluid ? Math.round(fluid.max) : undefined
}

/**
 * The type one element's declarations compose when two or more rules set it.
 * The cascade keeps each field from the rule that wins it (`h1` sets the line
 * height, `.hero h1` the size), so the element's role is all of them together;
 * one rule's role alone would drop the others' fields.
 */
export function composedType(
  uses: readonly Use[],
): Partial<TypeRole> | undefined {
  const typed = uses.filter(
    (use) => TYPE_PROPS.has(use.property) && !use.runtime?.length,
  )
  if (new Set(typed.map((use) => use.rule)).size < 2) return undefined
  return typeTuples(typed.map((use) => ({ ...use, rule: 0 }))).get(0)
}

/** The width longhands each border shorthand sets. */
const WIDTHS_OF: Record<string, readonly string[]> = {
  border: ['borderWidth', 'borderTopWidth', 'borderBottomWidth'],
  borderTop: ['borderTopWidth'],
  borderBottom: ['borderBottomWidth'],
}

/**
 * The border rules one element's declarations compose, by width longhand.
 * A width alone keeps the style the element has, but a part writes one rule
 * per side: `border: 4px solid` then `border-width: 3px` on one element is a
 * 3px solid rule, written whole (`borderWidth: 'px3'`).
 */
export function composedRules(
  uses: readonly Use[],
): Record<string, string> | undefined {
  const styles: Record<string, string> = {}
  const out: Record<string, string> = {}
  for (const use of uses) {
    if (use.runtime?.length) continue
    const widths = WIDTHS_OF[use.property]
    if (widths) {
      const { style } = borderParts(use.value)
      for (const prop of widths) {
        delete out[prop]
        if (style) styles[prop] = style
        else delete styles[prop]
      }
      continue
    }
    const alone = WIDTHS.has(use.property) && widthRule(use.value)
    const style = styles[use.property]
    if (alone && style) out[use.property] = `${alone.width} ${style}`
  }
  return Object.keys(out).length ? out : undefined
}

/** A composed rule's site name: its width and style, as a shorthand's. */
export function composedRuleName(value: string): string | undefined {
  const { width, style } = borderParts(value)
  const px = toPx(width ?? '')
  return px === undefined || !style ? undefined : ruleName(px, style)
}

/** The vocabulary's type role for a tuple, if it has one. */
export function roleOf(
  vocab: Vocabulary,
  tuple: Partial<TypeRole>,
): string | undefined {
  const key = roleKey(tuple)
  if (!key) return undefined
  return Object.keys(vocab.type).find(
    (role) => roleKey(vocab.type[role]!) === key,
  )
}

const roleKey = (tuple: Partial<TypeRole>) => {
  if (!tuple.fontSize || sizeKey(tuple.fontSize) === undefined) return undefined
  return [
    tuple.fontFamily ?? '',
    squash(tuple.fontSize),
    tuple.lineHeight ?? '',
    tuple.letterSpacing ?? '',
    tuple.font ?? '',
  ].join('|')
}

/** A measured value as a name: whole when it is, else to two decimals. */
const measuredName = (n: number) => String(Math.round(n * 100) / 100)

/** Build the vocabulary that covers these uses. */
export function buildVocabulary(
  uses: Use[],
  rootVars: ReadonlyMap<string, string>,
  tolerance: Tolerance = T,
  /** What several rules compose on one element: type tuples
   * (`composedType`) and border rules (`composedRules`). */
  composed: {
    types?: readonly Partial<TypeRole>[]
    rules?: readonly string[]
  } = {},
): Vocabulary {
  const live = uses.filter((use) => !use.runtime?.length)
  const seedsOf = (test: (value: string) => boolean) =>
    [...rootVars]
      .filter(([, value]) => test(value))
      .map(([name, value]) => [nameOf(name), value] as [string, string])

  // Colours, opaque, with alpha steps apart.
  const colorUses = live.flatMap((use) => {
    const raw = colorOf(use)
    const color = raw && measureColor(raw)
    return color && color.a > 0 ? [raw] : []
  })
  const opaque = (raw: string) => {
    const color = measureColor(raw)
    return color ? { ...color, a: 1 } : undefined
  }
  const colorClusters = cluster(
    tally(colorUses),
    opaque,
    (a, b) => deltaE(a, b) <= tolerance.color,
    seedsOf((value) => {
      const color = measureColor(value)
      return !!color && color.a === 1
    }),
  )
  const colors: Record<string, string> = {}
  let tone = 0
  for (const c of colorClusters)
    colors[c.name ?? `tone-${++tone}`] = c.name ? c.seed : hex(c.measured)
  const alphas = [
    ...new Set(
      colorUses
        .map((raw) => measureColor(raw)!.a)
        .filter((a) => a < 1)
        .map((a) => alphaStep(a, tolerance.color === 0)),
    ),
  ].sort((a, b) => a - b)

  // Fluid steps.
  const clampUses = live.flatMap((use) =>
    words(use.value).filter((word) => measureClamp(word)),
  )
  const fluidClusters = cluster(
    tally(clampUses),
    measureClamp,
    (a, b) => sameFluid(a, b, tolerance.length),
    seedsOf((value) => !!measureClamp(value)),
  )
  const fluid: Record<string, string> = {}
  let fluidIndex = 0
  for (const c of fluidClusters)
    fluid[c.name ?? `fluid-${++fluidIndex}`] = c.seed

  // Page widths: max-widths past the step scale.
  const widthUses = live.flatMap((use) => {
    if (use.property !== 'maxWidth') return []
    const px = toPx(use.value)
    return px !== undefined && px > STEPS.at(-1)! * 4 + tolerance.length
      ? [use.value]
      : []
  })
  const widthClusters = cluster(
    tally(widthUses),
    toPx,
    (a, b) => Math.abs(a - b) <= tolerance.length,
    seedsOf(
      (value) => (toPx(value) ?? 0) > STEPS.at(-1)! * 4 + tolerance.length,
    ),
  )
  const widths: Record<string, string> = {}
  for (const c of widthClusters)
    widths[c.name ?? `w${measuredName(c.measured)}`] = c.seed

  // Radii.
  const radiusUses = live.flatMap((use) =>
    use.property === 'borderRadius' && !use.value.includes('/')
      ? words(use.value).filter((word) => toPx(word) !== 0)
      : [],
  )
  const radii: Record<string, string> = {}
  const exactLength = tolerance.length === 0
  const kept = radiusUses.filter((raw) => !isFull(raw, exactLength))
  for (const c of cluster(
    tally(kept.filter((raw) => !isPercent(raw))),
    toPx,
    (a, b) => Math.abs(a - b) <= tolerance.length,
  ))
    if (c.measured > 0) radii[`r${measuredName(c.measured)}`] = c.seed
  // A percent radius follows the element's size, so no length stands for it.
  for (const raw of kept.filter(isPercent)) radii[`r${raw.trim()}`] = raw.trim()

  // Shadows.
  const shadowUses = live.flatMap((use) =>
    use.property === 'boxShadow' && use.value !== 'none' ? [use.value] : [],
  )
  const shadows: Record<string, string> = {}
  let shadowIndex = 0
  for (const c of cluster(tally(shadowUses), measureShadow, (a, b) =>
    sameShadow(a, b, tolerance),
  ))
    shadows[`shadow-${++shadowIndex}`] = c.seed
  // A shadow that reads a runtime variable (a ring in the page's surface
  // colour) has no measure to cluster by: each is a token, as written.
  for (const use of uses)
    if (use.property === 'boxShadow' && use.runtime?.length) {
      const value = squash(use.value)
      if (!Object.values(shadows).includes(value))
        shadows[`shadow-${++shadowIndex}`] = value
    }

  // Materials.
  const materials: Record<string, string> = {}
  let materialIndex = 0
  for (const [raw] of tally(
    live.flatMap((use) =>
      /^(Webkit)?[bB]ackdropFilter$/.test(use.property) && use.value !== 'none'
        ? [squash(use.value)]
        : [],
    ),
  ))
    materials[`material-${++materialIndex}`] = raw

  // Backgrounds: every gradient or image, exactly as written.
  const backgrounds: Record<string, string> = {}
  let backgroundIndex = 0
  for (const [raw] of tally(
    uses.flatMap((use) =>
      isBackground(use.property, use.value) ? [squash(use.value)] : [],
    ),
  ))
    backgrounds[`bg-${++backgroundIndex}`] = raw

  // Durations: the most used is `base`.
  const durationUses = live.flatMap((use) => {
    if (use.property === 'transition')
      return measureTransition(use.value).flatMap((layer) =>
        layer.duration ? [`${layer.duration}ms`] : [],
      )
    if (
      use.property === 'transitionDuration' ||
      use.property === 'animationDuration'
    )
      return splitList(use.value).filter((v) => toMs(v))
    if (use.property === 'animation')
      return animationDurations(use.value).map((ms) => `${ms}ms`)
    return []
  })
  const durations: Record<string, number> = {}
  for (const [index, c] of cluster(
    tally(durationUses),
    toMs,
    (a, b) => Math.abs(a - b) <= tolerance.duration,
  ).entries())
    durations[index === 0 ? 'base' : `d${measuredName(c.measured)}`] =
      c.measured
  if (!('base' in durations)) durations['base'] = 300

  // Ease: the root's, else the most used cubic-bezier.
  const easings = live.flatMap((use) =>
    use.property === 'transition'
      ? measureTransition(use.value).flatMap((layer) =>
          layer.easing ? [layer.easing] : [],
        )
      : use.property === 'transitionTimingFunction'
        ? [use.value]
        : [],
  )
  const rootEase = [...rootVars].find(([name]) => /ease/.test(name))?.[1]
  const ease = rootEase ?? tally(easings)[0]?.[0] ?? 'ease'

  // Border rules beyond the hairline, named by width and style.
  const rules: Record<string, string> = {}
  for (const use of live) {
    const alone = WIDTHS.has(use.property) && widthRule(use.value)
    if (alone) rules[alone.name] = alone.width
    if (!BORDERS[use.property]) continue
    const { width, style } = borderParts(use.value)
    const px = toPx(width ?? '')
    if (px === undefined || px === 0 || !style) continue
    const name = ruleName(px, style)
    if (name !== 'thin') rules[name] = `${width} ${style}`
  }
  for (const value of composed.rules ?? []) {
    const name = composedRuleName(value)
    if (name && name !== 'thin') rules[name] = value
  }

  // Transitions no site group fits, named by their properties.
  const transitions: Record<string, BrandTransitionLayer[]> = {}
  for (const [raw] of tally(
    uses.flatMap((use) =>
      use.property === 'transition' && squash(use.value) !== 'none'
        ? [squash(use.value)]
        : [],
    ),
  )) {
    const layers = brandLayers(raw, ease)
    if (siteGroup(layers)) continue
    if (Object.values(transitions).some((own) => sameLayers(own, layers)))
      continue
    const base = layers.map((layer) => layer.property).join('-')
    let name = base
    for (let n = 2; name in TRANSITIONS || name in transitions; n++)
      name = `${base}-${n}`
    transitions[name] = layers
  }

  // Fonts and type roles.
  const fonts: Record<string, string> = {}
  for (const [name, value] of seedsOf((value) =>
    /,\s*(sans-serif|serif|monospace|system-ui)\b/.test(value),
  ))
    fonts[name] = value
  let fontIndex = 0
  const tuples = [...typeTuples(live).values(), ...(composed.types ?? [])]
  for (const tuple of tuples) {
    if (!tuple.fontFamily) continue
    if (!Object.values(fonts).includes(tuple.fontFamily))
      fonts[`font-${++fontIndex}`] = tuple.fontFamily
  }
  const roles = tally(
    tuples.flatMap((tuple) => {
      const key = roleKey(tuple)
      return key ? [key] : []
    }),
  )
  const type: Record<string, TypeRole> = {}
  const sorted = roles
    .map(([key]) => key)
    .sort(
      (a, b) =>
        (sizeKey(b.split('|')[1]!) ?? 0) - (sizeKey(a.split('|')[1]!) ?? 0),
    )
  for (const [index, key] of sorted.entries()) {
    const [fontFamily, fontSize, lineHeight, letterSpacing, font] =
      key.split('|')
    type[`type-${index + 1}`] = {
      ...(font ? { font } : {}),
      ...(fontFamily ? { fontFamily } : {}),
      fontSize: fontSize!,
      ...(lineHeight ? { lineHeight } : {}),
      ...(letterSpacing ? { letterSpacing } : {}),
    }
  }

  // Values a site token lacks, whole, by the token they extend: values a
  // script drives, keywords the site does not list, elliptical radii.
  const values: Record<string, string[]> = {}
  for (const use of uses) {
    const name = DRIVEN(use.property)
    const value = squash(use.value)
    if (!name || isBackground(use.property, value)) continue
    const lacking = use.runtime?.length
      ? true
      : KEYWORDS[use.property]
        ? !KEYWORDS[use.property]!.includes(value) &&
          !CSS_WIDE.test(value) &&
          !(use.property === 'zIndex' && /^-?\d+$/.test(value))
        : use.property === 'borderRadius'
          ? value.includes('/')
          : TIMES.has(use.property)
    if (lacking && !(values[name] ??= []).includes(value))
      values[name].push(value)
  }

  // Steps: lengths no step of the shared scale is within tolerance of;
  // sizes: lengths no step can say, kept as written.
  const steps = new Set<number>()
  const sizes = new Set<string>()
  for (const use of uses)
    for (const part of spaceParts(use.property, use.value)) {
      const px = toPx(part)
      if (measureClamp(part)) continue
      if (px === undefined) {
        if (part !== '100%' && isSize(part)) sizes.add(part)
        continue
      }
      if (
        use.property === 'maxWidth' &&
        px > STEPS.at(-1)! * 4 + tolerance.length
      )
        continue
      const scale = px < 0 ? NEGATIVE_STEPS : STEPS
      const near = scale.some(
        (step) => Math.abs(step * 4 - px) <= tolerance.length,
      )
      if (!near) steps.add(px / 4)
    }

  return {
    ...(steps.size ? { steps: [...steps].sort((a, b) => a - b) } : {}),
    ...(sizes.size ? { sizes: [...sizes].sort() } : {}),
    ...(Object.keys(values).length ? { values } : {}),
    ...(tolerance === T ? {} : { tolerance }),
    ...(backgroundIndex ? { backgrounds } : {}),
    ...(Object.keys(transitions).length ? { transitions } : {}),
    ...(Object.keys(rules).length ? { rules } : {}),
    colors,
    alphas,
    fonts,
    type,
    radii,
    shadows,
    materials,
    widths,
    fluid,
    ease,
    durations,
  }
}

/**
 * Whether a radius is the site's `full` (9999px). At zero length tolerance
 * only that value is; otherwise a circle's 50% and any pill radius from
 * 999px up round to it.
 */
const isFull = (raw: string, exact = false) => {
  const px = toPx(raw)
  if (exact) return px === 9999
  return raw.trim() === '50%' || (px !== undefined && px >= 999)
}
const isPercent = (raw: string) => /^[\d.]+%$/.test(raw.trim())

const sameLayer = (a: ShadowLayer, b: ShadowLayer, T: Tolerance) =>
  a.inset === b.inset &&
  a.lengths.length === b.lengths.length &&
  a.lengths.every((n, i) => Math.abs(n - b.lengths[i]!) <= T.length) &&
  (!a.color || !b.color
    ? a.color === b.color
    : deltaE(a.color, b.color) <= T.color &&
      // An exact import keeps every alpha; otherwise they merge in 5% steps.
      Math.abs(a.color.a - b.color.a) <= (T.color === 0 ? 0 : 0.05))

const sameShadow = (a: ShadowLayer[], b: ShadowLayer[], T: Tolerance) =>
  a.length === b.length && a.every((layer, i) => sameLayer(layer, b[i]!, T))

type Hit = { token: string; distance: number; unit: 'ΔE' | 'px' | 'ms' }

const nearestColor = (vocab: Vocabulary, raw: string): Hit | undefined => {
  const color = measureColor(raw)
  if (!color) return undefined
  let best: Hit | undefined
  for (const [name, value] of Object.entries(vocab.colors)) {
    const own = measureColor(value)
    if (!own) continue
    const distance = deltaE(own, color)
    if (!best || distance < best.distance) {
      const pct = alphaStep(color.a, vocab.tolerance?.color === 0)
      best = {
        token: color.a >= 1 ? name : `${name}/${pct}`,
        distance,
        unit: 'ΔE',
      }
    }
  }
  return best
}

const nearestSpace = (vocab: Vocabulary, raw: string): Hit | undefined => {
  const value = raw.trim()
  if (value === 'auto' || value === '100%')
    return { token: value, distance: 0, unit: 'px' }
  const clamp = measureClamp(value)
  if (clamp) {
    const exact = vocab.tolerance?.length === 0
    let best: Hit | undefined
    for (const [name, own] of Object.entries(vocab.fluid)) {
      const fluid = measureClamp(own)
      // Ends past tolerance still give a drift hit; a different scaling never
      // does, and an exact import has a token for each clamp as written.
      if (!fluid || !sameFluid(fluid, clamp, exact ? 0 : Infinity)) continue
      const distance = Math.max(
        Math.abs(fluid.min - clamp.min),
        Math.abs(fluid.max - clamp.max),
      )
      if (!best || distance < best.distance)
        best = { token: name, distance, unit: 'px' }
    }
    return best
  }
  const px = toPx(value)
  if (px === undefined) return sizeHit(vocab, value)
  let best: Hit | undefined
  for (const step of [...STEPS, ...(vocab.steps ?? []).filter((n) => n >= 0)]) {
    const distance = Math.abs(step * 4 - px)
    if (!best || distance < best.distance)
      best = { token: String(step), distance, unit: 'px' }
  }
  return best
}

const nearestOf = (
  table: Record<string, string>,
  measure: (raw: string) => number | undefined,
  raw: string,
): Hit | undefined => {
  const target = measure(raw)
  if (target === undefined) return undefined
  let best: Hit | undefined
  for (const [name, value] of Object.entries(table)) {
    const own = measure(value)
    if (own === undefined) continue
    const distance = Math.abs(own - target)
    if (!best || distance < best.distance)
      best = { token: name, distance, unit: 'px' }
  }
  return best
}

const describe = (hit: Hit | undefined) =>
  hit
    ? `; nearest ${hit.token} at ${hit.distance}${hit.unit === 'ΔE' ? ' ΔE' : hit.unit}`
    : ''

/** A margin: a space step, or below zero the negative of one. */
const nearestOffset = (vocab: Vocabulary, raw: string): Hit | undefined => {
  const value = raw.trim()
  if (value === '100%') return undefined
  if (!value.startsWith('-')) return nearestSpace(vocab, value)
  const px = toPx(value.slice(1))
  if (px === undefined) return sizeHit(vocab, value)
  let best: Hit | undefined
  for (const step of [
    ...NEGATIVE_STEPS,
    ...(vocab.steps ?? []).filter((n) => n < 0),
  ]) {
    const distance = Math.abs(step * 4 + px)
    if (!best || distance < best.distance)
      best = { token: String(step), distance, unit: 'px' }
  }
  return best
}

const withinOf = (T: Tolerance) => (hit: Hit) =>
  hit.distance <=
  (hit.unit === 'ΔE' ? T.color : hit.unit === 'ms' ? T.duration : T.length)

/** A length only the page's geometry can say: relative units and expressions. */
const isSize = (part: string) =>
  /^-?\d*\.?\d+(%|[sdl]?v(h|w|min|max|i|b)|ch|em|ex|lh)$/.test(part) ||
  /^-?(calc|min|max|clamp|var)\(/.test(part)

/** Intrinsic sizes every size prop takes; a max size also takes none. */
const INTRINSIC = new Set(['max-content', 'min-content', 'fit-content'])
const SIZE_PROPS = new Set([
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
])

/** A brand size, matched exactly as written. */
const sizeHit = (vocab: Vocabulary, part: string): Hit | undefined =>
  vocab.sizes?.includes(part)
    ? { token: part, distance: 0, unit: 'px' }
    : undefined

/** The lengths a space, margin or offset declaration sets, side by side. */
const spaceParts = (property: string, value: string): string[] =>
  SPACE[property] || MARGIN[property] || OFFSETS.has(property)
    ? words(value).filter((part) => part !== '0')
    : []

/** The outcome of one declaration against a vocabulary. */
export function classify(
  use: Use,
  vocab: Vocabulary,
  roles: ReadonlyMap<number, string | undefined>,
): Outcome {
  const { property } = use
  const value = squash(use.value)
  const T = vocab.tolerance ?? DEFAULT_TOLERANCE
  const within = withinOf(T)
  const token = (prop: string, hit: Hit | { token: string }): Outcome => ({
    kind: 'token',
    prop,
    token: hit.token,
    ...('distance' in hit ? { distance: hit.distance, unit: hit.unit } : {}),
  })
  const drift = (what: string, hit: Hit | undefined): Outcome => ({
    kind: 'raw',
    reason: `${what} ${value} is outside tolerance${describe(hit)}`,
  })

  if (vocab.properties?.[property]?.includes(value))
    return token(property, { token: value })
  const extended = DRIVEN(property)
  if (extended && vocab.values?.[extended]?.includes(value))
    return token(extended, { token: value })
  if (property === 'animationRange') return token('range', { token: value })
  if (property === 'boxShadow' && use.runtime?.length) {
    const name = Object.keys(vocab.shadows).find(
      (key) => vocab.shadows[key] === value,
    )
    if (name) return token('elevation', { token: name })
  }
  if (use.runtime?.length) {
    const lengths =
      SPACE[property] ||
      MARGIN[property] ||
      OFFSETS.has(property) ||
      property === 'inset'
    const image = isBackground(property, value)
    if (!lengths && !image && !FREE.has(property) && property !== 'transition')
      return {
        kind: 'raw',
        reason: `reads a runtime variable (${use.runtime.join(', ')})`,
      }
  }
  // `font: inherit` under the rule's own size is part of the rule's role.
  if (property === 'font' && roles.get(use.rule))
    return token('typeRole', { token: roles.get(use.rule)! })
  if (value === 'inherit') {
    if (PAINT[property]) return token(PAINT[property]!, { token: value })
    if (property === 'borderRadius') return token('radius', { token: value })
    if (property === 'font') return token('typeRole', { token: value })
  }
  if (CSS_WIDE.test(value))
    return { kind: 'raw', reason: `CSS-wide keyword ${value} has no token` }

  const background = isBackground(property, value)
  if (background) {
    const name = Object.keys(vocab.backgrounds ?? {}).find(
      (key) => vocab.backgrounds![key] === value,
    )
    if (name) return token(BACKGROUNDS[property]!, { token: name })
  }
  if (BACKGROUNDS[property] && value === 'none')
    return token(BACKGROUNDS[property]!, { token: 'none' })
  if (
    PAINT[property] &&
    (COLOR_KEYWORDS.has(value) ||
      (value === 'none' && SVG_PAINTS.has(property)))
  )
    return token(PAINT[property]!, { token: value })

  // An SVG paint server (`url(#grad)`) is markup's, so the brand declares it.
  if (SVG_PAINTS.has(property) && value.startsWith('url('))
    return { kind: 'raw', reason: `no site token for ${property}` }

  if (PAINT[property]) {
    const hit = nearestColor(vocab, value)
    if (!hit) {
      if (property === 'background' && /gradient|url\(/.test(value))
        return {
          kind: 'raw',
          reason: 'background image or gradient has no token',
        }
      if (/^(transparent|none)$/.test(value))
        return { kind: 'raw', reason: `${value} has no colour token` }
      return {
        kind: 'raw',
        reason: `${property} ${value} is not a single measurable colour`,
      }
    }
    return within(hit) ? token(PAINT[property]!, hit) : drift('colour', hit)
  }

  if (WIDTHS.has(property)) {
    const alone = widthRule(value)
    return alone && vocab.rules?.[alone.name]
      ? token(property, { token: alone.name })
      : { kind: 'raw', reason: `border width ${value} is not a brand rule` }
  }

  if (BORDERS[property]) {
    if (value === 'none' || value === '0')
      return token(BORDERS[property]!, { token: 'none' })
    const { width, style, color = 'currentColor' } = borderParts(value)
    const px = toPx(width ?? '1px')
    if (px === undefined || !style)
      return {
        kind: 'raw',
        reason: `border ${value} is not a width and a style`,
      }
    const rule = ruleName(px, style)
    if (rule !== 'thin' && !vocab.rules?.[rule])
      return { kind: 'raw', reason: `border rule ${rule} is not a brand rule` }
    const paint = COLOR_KEYWORDS.has(color)
      ? { token: color, distance: 0, unit: 'ΔE' as const }
      : nearestColor(vocab, color)
    if (!paint)
      return { kind: 'raw', reason: `border colour ${color} is not measurable` }
    if (!within(paint)) return drift('border colour', paint)
    return token(`${BORDERS[property]} + ${BORDER_COLORS[property]}`, {
      token: `${rule} ${paint.token}`,
    })
  }

  if (SPACE[property]) {
    if (
      SIZE_PROPS.has(property) &&
      (INTRINSIC.has(value) || (value === 'none' && property.startsWith('max')))
    )
      return token(SPACE[property]!, { token: value })
    if (property === 'maxWidth') {
      const hit = nearestOf(vocab.widths, toPx, value)
      if (hit && within(hit)) return token('contentWidth', hit)
    }
    const parts = words(value)
    if (property === 'padding' && parts.length > 1) {
      const sides = Object.entries(expandPadding(value))
      const hits = sides.map(([, side]) => nearestSpace(vocab, side))
      const lost = sides.find((_, index) => !hits[index])
      if (lost)
        return {
          kind: 'raw',
          reason: `${lost[1]} is not a step, a fluid clamp, auto or 100%`,
        }
      const off = hits.find((hit) => !within(hit!))
      if (off) return drift('length', off)
      return token(sides.map(([side]) => SPACE[side]!).join(' + '), {
        token: hits.map((hit) => hit!.token).join(' '),
      })
    }
    const pair = PAIRS[property]
    if (pair && parts.length === 2) {
      const hits = parts.map((part) => nearestSpace(vocab, part))
      if (hits.some((hit) => !hit))
        return {
          kind: 'raw',
          reason: `${value} is not a step, a fluid clamp, auto or 100%`,
        }
      const off = hits.find((hit) => !within(hit!))
      if (off) return drift('length', off)
      return token(pair.join(' + '), {
        token: hits.map((hit) => hit!.token).join(' '),
      })
    }
    if (parts.length > 1)
      return {
        kind: 'raw',
        reason: `${parts.length}-value ${property} has no token`,
      }
    const hits = parts.map((part) => nearestSpace(vocab, part))
    if (hits.some((hit) => !hit))
      return {
        kind: 'raw',
        reason: `${value} is not a step, a fluid clamp, auto or 100%`,
      }
    if (!hits.every((hit) => within(hit!)))
      return drift(
        'length',
        hits.find((hit) => !within(hit!)),
      )
    return token(SPACE[property]!, hits[0]!)
  }

  if (OFFSETS.has(property) || property === 'inset') {
    if (property === 'inset') return token('inset', { token: value })
    const hit = nearestOffset(vocab, value)
    if (hit && within(hit) && hit.token !== '100%') return token(property, hit)
    return toPx(value) !== undefined
      ? drift('offset', hit)
      : token(property, { token: value })
  }

  if (MARGIN[property]) {
    const sides =
      property === 'margin'
        ? Object.entries(expandPadding(value)).map(
            ([side, part]) =>
              [MARGIN[side.replace('padding', 'margin')]!, part] as const,
          )
        : words(value).length === 1
          ? [[MARGIN[property]!, value] as const]
          : []
    if (!sides.length)
      return { kind: 'raw', reason: `${property} ${value} has no token` }
    const hits = sides.map(([, part]) => nearestOffset(vocab, part))
    const lost = sides.find((_, index) => !hits[index])
    if (lost)
      return {
        kind: 'raw',
        reason: `margin ${lost[1]} is not a step, a negative step, a fluid clamp or auto`,
      }
    const off = hits.find((hit) => !within(hit!))
    if (off) return drift('margin', off)
    return token(sides.map(([side]) => side).join(' + '), {
      token: hits.map((hit) => hit!.token).join(' '),
    })
  }

  if (property === 'borderRadius') {
    const exactLength = vocab.tolerance?.length === 0
    const percent = (raw: string): Hit | undefined =>
      isPercent(raw) && vocab.radii[`r${raw.trim()}`]
        ? { token: `r${raw.trim()}`, distance: 0, unit: 'px' }
        : undefined
    if (isFull(value, exactLength)) return token('radius', { token: 'full' })
    const whole = percent(value)
    if (whole) return token('radius', whole)
    if (toPx(value) === 0) return token('radius', { token: 'none' })
    if (value.includes('/'))
      return { kind: 'raw', reason: 'an elliptical radius has no token' }
    if (words(value).length > 1) {
      const [a, b = a, c = a, d = b] = words(value) as [string, ...string[]]
      const corners = [a, b, c, d].map((corner) =>
        isFull(corner, exactLength)
          ? { token: 'full', distance: 0, unit: 'px' as const }
          : (percent(corner) ??
            (toPx(corner) === 0
              ? { token: 'none', distance: 0, unit: 'px' as const }
              : nearestOf(vocab.radii, toPx, corner))),
      )
      if (corners.some((hit) => !hit))
        return { kind: 'raw', reason: `radius ${value} is not measurable` }
      const off = corners.find((hit) => !within(hit!))
      if (off) return drift('radius', off)
      return token(
        'radiusTopLeft + radiusTopRight + radiusBottomRight + radiusBottomLeft',
        { token: corners.map((hit) => hit!.token).join(' ') },
      )
    }
    const hit = nearestOf(vocab.radii, toPx, value)
    return hit && within(hit) ? token('radius', hit) : drift('radius', hit)
  }

  if (property === 'boxShadow') {
    if (value === 'none') return token('elevation', { token: 'none' })
    const layers = measureShadow(value)
    if (!layers) return { kind: 'raw', reason: 'shadow is not measurable' }
    const name = Object.keys(vocab.shadows).find((key) => {
      const own = measureShadow(vocab.shadows[key]!)
      return own && sameShadow(own, layers, T)
    })
    return name
      ? token('elevation', { token: name })
      : { kind: 'raw', reason: `shadow ${value} matches no shadow token` }
  }

  if (/^(Webkit)?[bB]ackdropFilter$/.test(property)) {
    if (value === 'none') return token('material', { token: 'none' })
    const name = Object.keys(vocab.materials).find(
      (key) => vocab.materials[key] === value,
    )
    return name
      ? token('material', { token: name })
      : { kind: 'raw', reason: `backdrop filter ${value} matches no material` }
  }

  if (property === 'fontWeight') {
    const weight = WEIGHTS[value]
    return weight
      ? token('weight', { token: weight })
      : { kind: 'raw', reason: `weight ${value} is not 400, 500, 600 or 700` }
  }

  if (TYPE_PROPS.has(property)) {
    const role = roles.get(use.rule)
    return role
      ? token('typeRole', { token: role })
      : {
          kind: 'raw',
          reason: 'its rule has no measurable font size, so no type role',
        }
  }

  if (property === 'transition' && value === 'none')
    return token('transition', { token: 'none' })
  if (property === 'transition') {
    const own = brandLayers(value, vocab.ease)
    const named = siteGroup(own)
      ? undefined
      : Object.keys(vocab.transitions ?? {}).find((key) =>
          sameLayers(vocab.transitions![key]!, own),
        )
    if (named) return token('transition', { token: named })
    const layers = measureTransition(value)
    const set = layers
      .map((layer) => layer.property)
      .sort()
      .join(',')
    const group = Object.keys(TRANSITIONS).find(
      (key) => TRANSITIONS[key] === set,
    )
    if (!group)
      return { kind: 'raw', reason: `transition of ${set} is no site group` }
    const durations = new Set(layers.map((layer) => layer.duration))
    const easings = new Set(layers.map((layer) => layer.easing ?? 'ease'))
    if (durations.size > 1)
      return { kind: 'raw', reason: 'transition mixes durations' }
    if (layers.some((layer) => layer.delay))
      return { kind: 'raw', reason: 'transition has a delay' }
    if (easings.size > 1 || squash([...easings][0]!) !== squash(vocab.ease))
      return {
        kind: 'raw',
        reason: `transition easing ${[...easings].join(', ')} is not the brand ease`,
      }
    const hit = nearestOf(
      Object.fromEntries(
        Object.entries(vocab.durations).map(([k, ms]) => [k, `${ms}ms`]),
      ),
      toMs,
      `${[...durations][0] ?? 0}ms`,
    )
    if (!hit || hit.distance > T.duration)
      return drift('duration', hit && { ...hit, unit: 'ms' })
    return token('transition', {
      token: hit.token === 'base' ? group : `${group}/${hit.token}`,
    })
  }

  if (property === 'opacity')
    return Number.isFinite(Number(value))
      ? token('opacity', { token: value })
      : { kind: 'raw', reason: `opacity ${value} is not a number` }

  if (FREE.has(property)) return token(property, { token: value })
  if (KEYWORDS[property]) {
    if (property === 'flexDirection')
      return KEYWORDS[property].includes(value)
        ? token('flexLayout', { token: value })
        : { kind: 'raw', reason: `${value} is not a flex direction token` }
    return KEYWORDS[property].includes(value) ||
      (property === 'zIndex' && /^-?\d+$/.test(value))
      ? token(property, { token: value })
      : {
          kind: 'raw',
          reason: `${property} ${value} is not one of the site values`,
        }
  }

  if (property.startsWith('--'))
    return {
      kind: 'raw',
      reason: 'a custom property the page sets on this element',
    }
  if (ANIMATION_LONGHANDS.has(property))
    return {
      kind: 'raw',
      reason: 'an animation longhand, read with the animation it shapes',
    }
  if (SITE_TOKENS.has(property))
    return {
      kind: 'raw',
      reason: `${property} is a site token and ${value} is not one of its values`,
    }
  return { kind: 'raw', reason: `no site token for ${property}` }
}

/**
 * The properties no site token covers, with the values the page gives them:
 * what the brand declares so that each such value is a token. A value that
 * reads a runtime variable counts: the brand declares the variable too.
 */
export function declaredProperties(
  uses: Use[],
  vocab: Vocabulary,
  roles: ReadonlyMap<number, string | undefined>,
): Record<string, string[]> {
  const found = new Map<string, Set<string>>()
  for (const use of uses) {
    if (use.property.startsWith('--')) continue
    const { runtime: _, ...plain } = use
    const outcome = classify(plain, { ...vocab, properties: {} }, roles)
    if (
      outcome.kind !== 'raw' ||
      outcome.reason !== `no site token for ${use.property}`
    )
      continue
    let values = found.get(use.property)
    if (!values) found.set(use.property, (values = new Set()))
    values.add(squash(use.value))
  }
  return Object.fromEntries(
    [...found]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([property, values]) => [property, [...values]]),
  )
}

/** The type role each rule's font tuple names, for `classify`. */
export function rolesByRule(
  uses: Use[],
  vocab: Vocabulary,
): Map<number, string | undefined> {
  const out = new Map<number, string | undefined>()
  for (const [rule, tuple] of typeTuples(
    uses.filter((use) => !use.runtime?.length),
  )) {
    const key = roleKey(tuple)
    if (!key) {
      out.set(rule, undefined)
      continue
    }
    const name = Object.keys(vocab.type).find(
      (role) => roleKey(vocab.type[role]!) === key,
    )
    out.set(rule, name)
  }
  return out
}
