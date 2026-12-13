/**
 * `defineSiteSystem`: a whole marketing-site system from one brand object.
 *
 * A brand states only what is its own: colour names, fonts, type roles, radii,
 * shadows, materials, page widths, fluid steps, grid templates, one easing and
 * a few durations. Everything else a page needs (layout, flex, inset, z-index,
 * opacity, cursor, object-fit, aspect ratio, quarter-rem spacing, colour alpha,
 * transitions and a compositor-layer hint) comes from here, so a new direction
 * is a short brand file rather than a re-declared vocabulary.
 *
 * Colours and fonts are CSS custom properties the site sets itself
 * (`--color-<name>`, `--font-<name>`), declared as external variables.
 */
import {
  DEFAULT_ALPHA_STEPS,
  defineSystem,
  defineToken,
  type TokenConfig,
} from '@toned/core'
import type { ContextDeclaration, StateDeclaration } from '@toned/core/system'
import type { CSSProperties } from 'react'

import * as layout from '../base/layout.ts'
import { siteDocumentCss, type SiteDocument } from './document.ts'

type Declarations = Readonly<Record<string, string | number>>

/** CSS properties a brand declares, each with the exact values it allows. */
export type DeclaredProperties = {
  readonly [P in keyof CSSProperties]?: readonly string[]
}

/** A token per declared property, taking only its listed values. */
type DeclaredTokens<P extends DeclaredProperties> = {
  readonly [K in keyof P]: TokenConfig<
    P[K] extends readonly string[] ? P[K] : readonly never[],
    CSSProperties
  >
}

/** A site token as the brand extends it: its values and its resolver. */
type AnyToken = {
  values: readonly unknown[]
  resolve: (value: unknown, ...rest: unknown[]) => Record<string, unknown>
}

/** Site tokens with the brand's literal values added to their own. */
type ExtendedTokens<T, V extends Record<string, readonly string[]>> = {
  readonly [K in keyof T]: K extends keyof V
    ? T[K] extends TokenConfig<infer Values, infer Result>
      ? Omit<T[K], 'values' | 'resolve'> &
          TokenConfig<readonly (Values[number] | V[K][number])[], Result>
      : T[K]
    : T[K]
}

/**
 * Custom properties a part sets, each typed: `'number'` takes any number (a
 * stagger index, a bar height), a list takes exactly its values.
 */
export type DeclaredParameters = {
  readonly [name: `--${string}`]:
    | 'number'
    | readonly string[]
    | RegisteredParameter
}

/**
 * A parameter the browser knows the type of (`@property`), so a transition
 * or an animation interpolates it instead of jumping. A `<number>` without
 * values takes any number; any other syntax lists the values a part may set.
 */
export interface RegisteredParameter {
  readonly syntax:
    | '<color>'
    | '<number>'
    | '<length>'
    | '<percentage>'
    | '<length-percentage>'
    | '<angle>'
    | '<time>'
  readonly initial: string
  /** Whether descendants inherit it; `true` unless set. */
  readonly inherits?: boolean
  readonly values?: readonly string[]
}

/** A token per parameter, named as the custom property it sets. */
type ParameterTokens<P extends DeclaredParameters> = {
  readonly [K in keyof P]: P[K] extends readonly string[]
    ? TokenConfig<P[K], CSSProperties>
    : P[K] extends { readonly values: infer V extends readonly string[] }
      ? TokenConfig<V, CSSProperties>
      : TokenConfig<readonly number[], CSSProperties> & { dynamic: 'number' }
}

/** The `@property` rules for a brand's registered parameters. */
function registeredParameters(parameters: DeclaredParameters = {}): string[] {
  return Object.entries(parameters).flatMap(([name, type]) =>
    typeof type === 'object' && 'syntax' in type
      ? [
          `@property ${name}{syntax:'${type.syntax}';inherits:${type.inherits ?? true};initial-value:${type.initial}}`,
        ]
      : [],
  )
}

/** Viewport range, in rem, over which a fluid size goes from min to max. */
const FLUID_FROM = 22.5
const FLUID_TO = 90

const round = (value: number) => Number(value.toFixed(4))

/**
 * A size that grows linearly from `min` rem at a 360px viewport to `max` rem
 * at 1440px, and holds outside that range.
 */
export {
  siteDocumentCss,
  type SiteDocument,
  type SiteDocumentLayer,
} from './document.ts'

export function fluid(min: number, max: number): string {
  if (!(min <= max)) {
    throw new Error(`fluid(${min}, ${max}): min must not exceed max`)
  }
  const slope = (max - min) / (FLUID_TO - FLUID_FROM)
  const intercept = min - slope * FLUID_FROM
  return `clamp(${min}rem, calc(${round(intercept)}rem + ${round(slope * 100)}vw), ${max}rem)`
}

/**
 * A frosted surface: a translucent brand colour, a backdrop blur and a hairline
 * highlight. `fill` is a brand colour name; `alpha` its opacity in percent.
 */
export function glass(options: {
  fill: string
  alpha: number
  blur: number
  saturate?: number
  highlight?: string
}): Declarations {
  const filter = `blur(${options.blur}px) saturate(${options.saturate ?? 1.4})`
  return {
    backgroundColor: `color-mix(in oklab, var(--color-${options.fill}) ${options.alpha}%, transparent)`,
    backdropFilter: filter,
    WebkitBackdropFilter: filter,
    boxShadow: `inset 0 1px 0 ${options.highlight ?? 'rgb(255 255 255 / 0.5)'}`,
  }
}

export const STEPS = [
  0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24,
  28, 32, 36, 40, 48, 56, 64, 72, 80, 96, 120, 160,
] as const

/** The steps below zero, for a margin that overlaps a neighbour. */
export const NEGATIVE_STEPS = [
  -0.5, -1, -1.5, -2, -2.5, -3, -4, -5, -6, -7, -8, -9, -10, -11, -12, -14, -16,
] as const

const TRANSITIONS = {
  colors: 'color, background-color, border-color',
  opacity: 'opacity',
  transform: 'transform',
  shadow: 'box-shadow',
  all: 'color, background-color, border-color, transform, box-shadow, opacity',
} as const
type TransitionGroup = keyof typeof TRANSITIONS

/** One layer of a brand transition: a property, its ms, optional easing and delay. */
export interface TransitionLayer {
  property: string
  duration: number
  easing?: string
  /** ms, or an expression a script drives (`'calc(.3s + var(--i) * .055s)'`). */
  delay?: number | string
}

/** The media queries every site has, by key. */
export const SITE_MEDIA = {
  sm: '(min-width: 40rem)',
  md: '(min-width: 48rem)',
  lg: '(min-width: 64rem)',
  xl: '(min-width: 80rem)',
  'can-hover': '(hover: hover)',
} as const

/** The vendor pseudo-elements a site part styles, each through `$bridge`. */
export const SITE_BRIDGES = {
  placeholder: { selector: '::placeholder', properties: ['color'] },
  scrollbar: { selector: '::-webkit-scrollbar', properties: ['display'] },
  'details-marker': {
    selector: '::-webkit-details-marker',
    properties: ['display'],
  },
} as const

/** The states every site has, by alias. */
export const SITE_STATES = {
  disabled: ':disabled',
  'enabled-hover': ':enabled:hover',
  'focus-visible': ':focus-visible',
  selected: '[aria-selected="true"], [aria-checked="true"]',
  current: '[aria-current="page"]',
  pressed: '[aria-pressed="true"]',
  expanded: '[aria-expanded="true"]',
  open: '[open], [data-open]',
  first: ':first-child',
  last: ':last-child',
  'not-last': ':not(:last-child)',
} as const

export type SiteBrand<
  Colors extends readonly string[],
  Fonts extends readonly string[],
  Type extends Record<string, CSSProperties>,
  Radii extends Record<string, string>,
  Shadows extends Record<string, string>,
  Materials extends Record<string, Declarations>,
  Widths extends Record<string, string>,
  Fluid extends Record<string, string>,
  Grids extends Record<string, string>,
  Durations extends Record<string, number>,
  Animations extends {
    animation: unknown
    animations: unknown
    tokens: unknown
  },
  Media extends Record<string, `(${string})` | `supports (${string})`>,
  States extends Record<string, StateDeclaration>,
  Contexts extends Record<string, ContextDeclaration> = {},
  Variables extends readonly `--${string}`[] = [],
  Properties extends DeclaredProperties = {},
  Parameters extends DeclaredParameters = {},
  Steps extends readonly number[] = [],
  Backgrounds extends Record<string, string> = {},
  Transitions extends Record<string, readonly TransitionLayer[]> = {},
  Rules extends Record<string, BorderRule> = {},
  Sizes extends readonly string[] = [],
  Values extends Record<string, readonly string[]> = {},
> = {
  id: string
  colors: Colors
  fonts: Fonts
  type: Type
  radii: Radii
  shadows: Shadows
  materials: Materials
  widths: Widths
  fluid: Fluid
  grids: Grids
  /** The site's one easing; a rare exception goes through `$style`. */
  ease: string
  /** Named durations in ms; `base` is the default for a transition. */
  durations: Durations & { base: number }
  /** The result of `defineAnimations`. */
  animations: Animations
  /**
   * Added to, or replacing, the default sm/md/lg/xl/can-hover queries. A
   * value may be a feature query, `'supports (animation-timeline: scroll())'`,
   * which toggles under `@supports`.
   */
  media?: Media
  /** Added to, or replacing, the default aria and structural states. */
  states?: States
  /**
   * The document layer: box-sizing, the reduced-motion stop and the focus
   * ring every element follows. The system's `documentCss` renders it.
   */
  document?: SiteDocument
  /**
   * Context markers. A section's state for the parts inside it
   * (`hero: { states: ['in'] }`, read as `'@within hero:in'`), or a document
   * context the root provides (`js: { root: '[data-js]' }`, the no-JS gate).
   */
  contexts?: Contexts
  /**
   * Custom properties the page's own scripts or markup write, such as a
   * scroll progress (`--p`) or a stagger index (`--i`). Declared, a sheet
   * may read them in `$style` (`'calc(1 - var(--p))'`) and they keep their
   * names in the generated CSS.
   */
  variables?: Variables
  /**
   * CSS properties the site system has no token for, each with the exact
   * values this brand uses (`translate: ['0 -4px', '-50% 0']`). Each becomes
   * a token of the same name that takes only those values, so a one-off
   * value is a visible brand decision, not an escape hatch.
   */
  properties?: Properties
  /**
   * Custom properties a part sets for its own CSS to read (`'--i': 'number'`,
   * `'--tint': ['var(--color-blush)', …]`). Each becomes a token named as the
   * property, typed by its declaration, and keeps its name in the CSS.
   */
  parameters?: Parameters
  /**
   * Space steps the shared scale lacks, in the same unit (one step is 4px,
   * `0.25rem`): `[0.25, 3.5]` adds 1px and 14px. They join every space,
   * size and margin token, so a page's exact lengths stay exact.
   */
  steps?: Steps
  /**
   * Alpha percentages the shared scale (every 5%) lacks: `[12, 84]` lets
   * `bgColor: 'ink/12'` compile to a class like `'ink/10'` does, instead of
   * an inline parameter, so a page's exact washes stay exact.
   */
  alphas?: readonly number[]
  /**
   * Exact lengths the steps cannot say, written as CSS writes them
   * (`'100svh'`, `'72%'`, `'calc(100svh - var(--nav))'`). They join every
   * space, size and margin token as static values, so the page's geometry
   * compiles to classes instead of inline styles.
   */
  sizes?: Sizes
  /**
   * Literal values added to a site token, written as CSS writes them: the
   * expressions a script drives (`opacity: ['calc(1 - var(--p) * 1.6)']`,
   * `textColor: ['var(--deep, var(--color-ink))']`). Each sets every field
   * the token sets and compiles to a static class.
   */
  values?: Values
  /**
   * Named background images: the page's gradients and pictures
   * (`glow: 'radial-gradient(…)'`). `bg` sets the `background` shorthand,
   * `bgImage` only the image, so each glow is a named brand decision.
   */
  backgrounds?: Backgrounds
  /**
   * Named transitions the shared groups lack: a page's own property sets,
   * mixed durations, delays or easings, each layer exact
   * (`reveal: [{ property: 'opacity', duration: 600 }, …]`). A layer without
   * an easing takes the brand ease.
   */
  transitions?: Transitions
  /**
   * Border rules beyond the 1px solid hairline, by name
   * (`'px2': '2px solid'`, `'dashed-px1.5': '1.5px dashed'`). Each joins the
   * `borderWidth`, `borderTopWidth` and `borderBottomWidth` tokens. A rule
   * with a width alone (`'width-px3': '3px'`) keeps the style the part has.
   */
  rules?: Rules
}

/** CSS colours every site has beside its brand colours, and `inherit`. */
export const COLOR_KEYWORDS = [
  'transparent',
  'currentColor',
  'inherit',
] as const
/** SVG paints add `none`, which no CSS colour property takes. */
export const PAINT_KEYWORDS = ['none', ...COLOR_KEYWORDS] as const

type BorderStyle = 'solid' | 'dashed' | 'dotted' | 'double'
/** A border rule: a width and a style, or a width alone. */
type BorderRule = `${number}px ${BorderStyle}` | `${number}px`

const keysOf = <O extends object>(record: O) =>
  Object.keys(record) as (keyof O & string)[]

export function defineSiteSystem<
  const Colors extends readonly string[],
  const Fonts extends readonly string[],
  const Type extends Record<string, CSSProperties>,
  const Radii extends Record<string, string>,
  const Shadows extends Record<string, string>,
  const Materials extends Record<string, Declarations>,
  const Widths extends Record<string, string>,
  const Fluid extends Record<string, string>,
  const Grids extends Record<string, string>,
  const Durations extends Record<string, number>,
  // oxlint-disable-next-line typescript/no-explicit-any -- defineAnimations' result
  const Animations extends { animation: any; animations: any; tokens: any },
  const Media extends Record<string, `(${string})` | `supports (${string})`> =
    {},
  const States extends Record<string, StateDeclaration> = {},
  const Contexts extends Record<string, ContextDeclaration> = {},
  const Variables extends readonly `--${string}`[] = [],
  const Properties extends DeclaredProperties = {},
  const Parameters extends DeclaredParameters = {},
  const Steps extends readonly number[] = [],
  const Backgrounds extends Record<string, string> = {},
  const Transitions extends Record<string, readonly TransitionLayer[]> = {},
  const Rules extends Record<string, BorderRule> = {},
  const Sizes extends readonly string[] = [],
  const Values extends Record<string, readonly string[]> = {},
>(
  brand: SiteBrand<
    Colors,
    Fonts,
    Type,
    Radii,
    Shadows,
    Materials,
    Widths,
    Fluid,
    Grids,
    Durations,
    Animations,
    Media,
    States,
    Contexts,
    Variables,
    Properties,
    Parameters,
    Steps,
    Backgrounds,
    Transitions,
    Rules,
    Sizes,
    Values
  >,
) {
  type Color = Colors[number]
  type Step = (typeof STEPS)[number]
  type Space =
    | Step
    | Steps[number]
    | keyof Fluid
    | 'auto'
    | '100%'
    | Sizes[number]

  const spaceValues = [
    ...new Set([...STEPS, ...(brand.steps ?? [])]),
    ...keysOf(brand.fluid),
    ...new Set(['auto', '100%', ...(brand.sizes ?? [])]),
  ] as unknown as readonly Space[]
  const spaceOf = (value: Space): string =>
    typeof value === 'number'
      ? `${value / 4}rem`
      : (brand.fluid[value as keyof Fluid] ?? (value as string))
  const space = (...fields: (keyof CSSProperties)[]) =>
    defineToken({
      values: spaceValues,
      properties: fields,
      resolve: (value) =>
        Object.fromEntries(fields.map((field) => [field, spaceOf(value)])),
    })

  /** A box size: a space, or an intrinsic keyword; a max size also takes none. */
  const INTRINSIC = ['max-content', 'min-content', 'fit-content'] as const
  const size = (field: keyof CSSProperties) =>
    defineToken({
      values: [...spaceValues, ...INTRINSIC] as readonly (
        | Space
        | (typeof INTRINSIC)[number]
      )[],
      resolve: (value) => ({ [field]: spaceOf(value as Space) }),
    })
  const maxSize = (field: keyof CSSProperties) =>
    defineToken({
      values: [...spaceValues, ...INTRINSIC, 'none'] as readonly (
        | Space
        | (typeof INTRINSIC)[number]
        | 'none'
      )[],
      resolve: (value) => ({ [field]: spaceOf(value as Space) }),
    })

  type Offset = Space | (typeof NEGATIVE_STEPS)[number]
  const offset = (...fields: (keyof CSSProperties)[]) =>
    defineToken({
      values: [...spaceValues, ...NEGATIVE_STEPS] as readonly Offset[],
      properties: fields,
      resolve: (value) =>
        Object.fromEntries(
          fields.map((field) => [field, spaceOf(value as Space)]),
        ),
    })

  /**
   * A position offset: any site step, below zero too, a brand size, or any
   * other CSS length, which stays an inline style.
   */
  const edge = (field: keyof CSSProperties) =>
    defineToken({
      values: [
        ...(spaceValues as readonly Offset[]),
        ...NEGATIVE_STEPS,
        new String(),
      ] as const,
      resolve: (value) => ({ [field]: spaceOf(value as Space) }),
    })

  /** A 1px solid rule on one side, or on every side, a brand rule, or none. */
  const rule = (side: 'border' | 'borderTop' | 'borderBottom') =>
    defineToken({
      values: ['thin', 'none', ...keysOf(brand.rules ?? {})] as readonly (
        | 'thin'
        | 'none'
        | (keyof Rules & string)
      )[],
      resolve: (value): CSSProperties => {
        const [width, style] =
          value === 'thin'
            ? ['1px', 'solid']
            : value === 'none'
              ? ['0', 'none']
              : brand.rules![value as keyof Rules]!.split(' ')
        return {
          [`${side}Width`]: width,
          ...(style ? { [`${side}Style`]: style } : {}),
        }
      },
    })

  const alphaSteps = [
    ...new Set([...DEFAULT_ALPHA_STEPS, ...(brand.alphas ?? [])]),
  ]
  const paint = <const K extends readonly string[]>(
    field: keyof CSSProperties,
    keywords: K,
  ) =>
    defineToken({
      values: [...brand.colors, ...keywords] as readonly (Color | K[number])[],
      resolve: (value) => ({
        [field]: keywords.includes(value) ? value : `var(--color-${value})`,
      }),
      alphaChannel: [field],
      alphaSteps,
    })

  /**
   * A token whose values are the keys of a record the brand declares. Its
   * resolver is typed to take any key: a brand may declare none (`widths:
   * {}`), and a resolver of `never` fits no token system, which reads every
   * resolver as taking `any`. It has no pseudo-element rules, so it drops
   * `pseudoRules`, whose value parameter would be `never` for the same brand.
   */
  const record = <R extends Record<string, unknown>>(
    values: R,
    resolve: (value: R[keyof R]) => Declarations,
  ): Omit<
    TokenConfig<readonly (keyof R & string)[], CSSProperties>,
    'resolve' | 'pseudoRules'
  > & {
    resolve: (key: string) => CSSProperties
  } => ({
    values: keysOf(values),
    resolve: (key: string) => resolve(values[key as keyof R]) as CSSProperties,
  })

  const durationKeys = keysOf(brand.durations) as (keyof Durations & string)[]
  const transitionValues = [
    'none',
    ...keysOf(brand.transitions ?? {}),
    ...keysOf(TRANSITIONS),
    ...keysOf(TRANSITIONS).flatMap((group) =>
      durationKeys.map((duration) => `${group}/${duration}`),
    ),
  ] as unknown as readonly (
    | 'none'
    | (keyof Transitions & string)
    | TransitionGroup
    | `${TransitionGroup}/${keyof Durations & string}`
  )[]

  const radii = { none: '0', ...brand.radii, full: '9999px' } as {
    none: string
    full: string
  } & Radii
  const corner = (field: keyof CSSProperties) =>
    record(radii, (r) => ({ [field]: r as string }))

  const tokens = {
    // Layout from the base vocabulary.
    display: layout.display,
    position: layout.position,
    overflow: layout.overflow,
    overflowX: defineToken({
      values: ['hidden', 'auto', 'visible', 'scroll', 'clip'],
      resolve: (value) => ({ overflowX: value }),
    }),
    overflowY: layout.overflowY,
    flexLayout: layout.flexLayout,
    flexWrap: layout.flexWrap,
    flexGrow: layout.flexGrow,
    flexShrink: layout.flexShrink,
    justifyContent: layout.justifyContent,
    justifyItems: layout.justifyItems,
    justifySelf: layout.justifySelf,
    alignContent: layout.alignContent,
    alignItems: layout.alignItems,
    alignSelf: layout.alignSelf,
    placeItems: layout.placeItems,
    placeSelf: layout.placeSelf,
    top: edge('top'),
    left: edge('left'),
    right: edge('right'),
    bottom: edge('bottom'),
    zIndex: layout.zIndex,
    cursor: layout.cursor,
    opacity: layout.opacity,
    pointerEvents: layout.pointerEvents,
    inset: defineToken({
      values: [0, 'auto', new String()] as const,
      resolve: (value) => ({ inset: String(value) }),
    }),
    objectFit: defineToken({
      values: ['cover', 'contain', 'fill', 'none'],
      resolve: (value) => ({ objectFit: value }),
    }),
    objectPosition: defineToken({
      values: ['center', 'top', 'bottom', new String()] as const,
      resolve: (value) => ({ objectPosition: String(value) }),
    }),
    aspectRatio: defineToken({
      values: ['1/1', '4/5', '3/4', '4/3', '16/9', new String()] as const,
      resolve: (value) => ({ aspectRatio: String(value) }),
    }),
    weight: defineToken({
      values: ['normal', 'medium', 'semibold', 'bold'],
      resolve: (value) => ({
        fontWeight: {
          normal: '400',
          medium: '500',
          semibold: '600',
          bold: '700',
        }[value],
      }),
    }),
    fontStyle: defineToken({
      values: ['normal', 'italic'],
      resolve: (value) => ({ fontStyle: value }),
    }),
    italic: defineToken({
      values: [true],
      resolve: () => ({ fontStyle: 'italic' }),
    }),
    textAlign: defineToken({
      values: ['left', 'center', 'right'],
      resolve: (value) => ({ textAlign: value }),
    }),
    listStyle: defineToken({
      values: ['none'],
      resolve: () => ({ listStyle: 'none', paddingLeft: '0' }),
    }),
    flex: defineToken({
      values: ['1', 'none'],
      resolve: (value) => ({ flex: value }),
    }),

    // Spacing: quarter-rem steps and the brand's fluid steps.
    width: size('width'),
    height: size('height'),
    minWidth: size('minWidth'),
    minHeight: size('minHeight'),
    maxWidth: maxSize('maxWidth'),
    maxHeight: maxSize('maxHeight'),
    gap: space('gap'),
    rowGap: space('rowGap'),
    columnGap: space('columnGap'),
    padding: space('padding'),
    paddingX: space('paddingLeft', 'paddingRight'),
    paddingY: space('paddingTop', 'paddingBottom'),
    paddingTop: space('paddingTop'),
    paddingBottom: space('paddingBottom'),
    paddingLeft: space('paddingLeft'),
    paddingRight: space('paddingRight'),
    /**
     * Gap spaces a run of siblings evenly. Margin is for what gap cannot say:
     * one element of a document offset from its flow (a lead set further
     * from its heading), a reset of a default, an overlap (a negative step),
     * and centring (`marginX: 'auto'`).
     */
    margin: offset('margin'),
    marginX: offset('marginLeft', 'marginRight'),
    marginY: offset('marginTop', 'marginBottom'),
    marginTop: offset('marginTop'),
    marginBottom: offset('marginBottom'),
    marginLeft: offset('marginLeft'),
    marginRight: offset('marginRight'),
    contentWidth: record(brand.widths, (maxWidth) => ({
      width: '100%',
      maxWidth: maxWidth as string,
    })),
    gridCols: defineToken({
      values: [
        1,
        2,
        3,
        4,
        5,
        6,
        12,
        ...keysOf(brand.grids),
      ] as unknown as readonly (1 | 2 | 3 | 4 | 5 | 6 | 12 | keyof Grids)[],
      resolve: (value) => ({
        display: 'grid',
        gridTemplateColumns:
          typeof value === 'number'
            ? `repeat(${value}, minmax(0, 1fr))`
            : brand.grids[value as keyof Grids]!,
      }),
    }),

    // Paint.
    bgColor: paint('backgroundColor', COLOR_KEYWORDS),
    textColor: paint('color', COLOR_KEYWORDS),
    borderColor: paint('borderColor', COLOR_KEYWORDS),
    borderTopColor: paint('borderTopColor', COLOR_KEYWORDS),
    borderBottomColor: paint('borderBottomColor', COLOR_KEYWORDS),
    svgFill: paint('fill', PAINT_KEYWORDS),
    svgStroke: paint('stroke', PAINT_KEYWORDS),
    bg: record(
      { none: 'none', ...brand.backgrounds } as { none: string } & Backgrounds,
      (b) => ({
        background: b as string,
      }),
    ),
    bgImage: record(
      { none: 'none', ...brand.backgrounds } as { none: string } & Backgrounds,
      (b) => ({
        backgroundImage: b as string,
      }),
    ),
    borderWidth: rule('border'),
    borderTopWidth: rule('borderTop'),
    borderBottomWidth: rule('borderBottom'),
    radius: record({ ...radii, inherit: 'inherit' }, (r) => ({
      borderRadius: r as string,
    })),
    radiusTopLeft: corner('borderTopLeftRadius'),
    radiusTopRight: corner('borderTopRightRadius'),
    radiusBottomRight: corner('borderBottomRightRadius'),
    radiusBottomLeft: corner('borderBottomLeftRadius'),
    elevation: record({ none: 'none', ...brand.shadows }, (s) => ({
      boxShadow: s as string,
    })),
    material: record(
      {
        none: { backdropFilter: 'none', WebkitBackdropFilter: 'none' },
        ...brand.materials,
      } as { none: Declarations } & Materials,
      (m) => m as Declarations,
    ),
    typeRole: record(
      { ...brand.type, inherit: { font: 'inherit' } } as Type & {
        inherit: CSSProperties
      },
      (t) => t as unknown as Declarations,
    ),

    // Motion.
    transition: defineToken({
      values: transitionValues,
      resolve: (value): CSSProperties => {
        if (value === 'none')
          return {
            transitionProperty: 'none',
            transitionDuration: '0s',
            transitionTimingFunction: 'ease',
            transitionDelay: '0s',
          }
        const layers = brand.transitions?.[value as keyof Transitions]
        if (layers)
          return {
            transitionProperty: layers.map((l) => l.property).join(', '),
            transitionDuration: layers.map((l) => `${l.duration}ms`).join(', '),
            transitionTimingFunction: layers
              .map((l) => l.easing ?? brand.ease)
              .join(', '),
            transitionDelay: layers
              .map((l) =>
                typeof l.delay === 'string' ? l.delay : `${l.delay ?? 0}ms`,
              )
              .join(', '),
          }
        const [group, duration] = (value as string).split('/') as [
          TransitionGroup,
          string?,
        ]
        const ms = brand.durations[(duration ?? 'base') as keyof Durations]
        return {
          transitionProperty: TRANSITIONS[group],
          transitionDuration: `${ms}ms`,
          transitionTimingFunction: brand.ease,
          transitionDelay: '0ms',
        }
      },
    }),
    /** animation, with duration, delay, easing and reducedMotion beside it. */
    ...(brand.animations.tokens as Animations['tokens']),
    /** Promote an overlay (grain, glow) to its own compositor layer. */
    layer: defineToken({
      values: ['own'],
      resolve: () => ({ willChange: 'transform' }),
    }),
  }

  const site = tokens as unknown as Record<string, AnyToken>
  for (const [name, extra] of Object.entries(brand.values ?? {})) {
    const token = site[name]
    if (!token) throw new Error(`${brand.id}: ${name} is not a site token`)
    if (name === 'transition')
      throw new Error(
        `${brand.id}: a transition is a brand transition, not a literal value`,
      )
    const sample = token.values.find(
      (value) => !(value instanceof Number || value instanceof String),
    )
    const fields = Object.keys(token.resolve(sample ?? 0, {}) ?? {})
    site[name] = {
      ...token,
      values: [...token.values, ...extra],
      resolve: (value, ...rest) =>
        extra.includes(value as string)
          ? Object.fromEntries(fields.map((field) => [field, value]))
          : token.resolve(value, ...rest),
    }
  }

  const declared = {} as Record<string, unknown>
  for (const [property, values] of Object.entries(brand.properties ?? {})) {
    if (property in tokens)
      throw new Error(
        `${brand.id}: ${property} is a site token; declare its values there, not in properties`,
      )
    declared[property] = defineToken({
      values: values as readonly string[],
      resolve: (value) => ({ [property]: value }) as CSSProperties,
    })
  }

  for (const [name, type] of Object.entries(brand.parameters ?? {})) {
    if (!name.startsWith('--'))
      throw new Error(
        `${brand.id}: parameter ${name} is not a custom property; name it --${name}`,
      )
    const registered =
      typeof type === 'object' && 'syntax' in type ? type : undefined
    if (registered && registered.syntax !== '<number>' && !registered.values)
      throw new Error(
        `${brand.id}: ${name} is a ${registered.syntax}; list the values a part may set`,
      )
    const values = registered ? registered.values : type
    declared[name] =
      values === undefined || values === 'number'
        ? defineToken({
            values: [],
            dynamic: 'number',
            resolve: (value) => ({ [name]: String(value) }) as CSSProperties,
          })
        : defineToken({
            values: values as readonly string[],
            resolve: (value) => ({ [name]: value }) as CSSProperties,
          })
  }

  const system = defineSystem({
    id: brand.id,
    targets: ['web'],
    // A site's carousels style their own buttons and markers, script-free.
    pseudoElements: ['scroll-button', 'scroll-marker', 'scroll-marker-group'],
    tokens: { ...tokens, ...declared } as unknown as ExtendedTokens<
      typeof tokens,
      Values
    > &
      DeclaredTokens<Properties> &
      ParameterTokens<Parameters>,
    conditions: {
      animations: brand.animations.animations as Animations['animations'],
      media: { ...SITE_MEDIA, ...brand.media } as typeof SITE_MEDIA & Media,
      states: { ...SITE_STATES, ...brand.states } as typeof SITE_STATES &
        States,
      bridges: SITE_BRIDGES,
      contexts: (brand.contexts ?? {}) as Contexts,
    },
    externalCssVariables: [
      ...brand.colors.map((name) => `--color-${name}` as const),
      ...brand.fonts.map((name) => `--font-${name}` as const),
      ...(brand.variables ?? []),
      ...(Object.keys(brand.parameters ?? {}) as `--${string}`[]),
    ] as readonly (
      | (keyof Parameters & `--${string}`)
      | `--color-${Color}`
      | `--font-${Fonts[number]}`
      | Variables[number]
    )[],
  })
  return Object.assign(system, {
    /** The document layer, for the page's global sheet. */
    documentCss: [
      ...registeredParameters(brand.parameters),
      siteDocumentCss(brand.document),
    ]
      .filter(Boolean)
      .join('\n'),
  })
}
