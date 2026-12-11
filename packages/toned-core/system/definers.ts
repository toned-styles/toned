/**
 * System definition functions.
 *
 * @module system/definers
 */
import { createCssExecutor } from '../backends/css/execute.ts'
import { createStylesheet } from '../stylesheet/StyleSheet.ts'
import type {
  DefaultSystemKind,
  DrawnPseudoElements,
} from '../types/stylesheet.ts'
import {
  type SystemTargets,
  type Target,
  type Targeted,
  TARGETS_LIST,
  type TargetsOf,
} from '../types/targets.ts'
import type { NamespacedVariables } from '../types/variables.ts'
import { immutableSnapshot } from '../utils/immutable.ts'
import {
  fixedConditions,
  type SystemDefinition,
  type SystemOptions,
} from './definition.ts'

export type { SystemDefinition, SystemOptions } from './definition.ts'

import {
  PSEUDO_ELEMENT_FAMILIES,
  type PseudoElementFamily,
} from '../core/pseudo-elements.ts'
import type {
  AnimationDefinition,
  AnimationKeyframeOffset,
  ResolveContext,
  StylesheetInput,
  StylesheetType,
  TokenAlphaConfig,
  TokenConfig,
  TokenStyleDeclaration,
  TokenSystem,
  Tokens,
  TokenTypeConfig,
} from '../types/index.ts'
import type { AnyDeclaration } from '../types/system.ts'
import type { AnyTokenConfig } from '../types/tokens.ts'
import {
  type AnimationRole,
  cssTime,
  keyframesNames,
  modeSlug,
  overrideModes,
  overrideValue,
  overrideVariable,
  validateAnimations,
} from './animations.ts'
import { getConfig, resolveModes } from './config.ts'
import { type Contexts, validateContexts } from './contexts.ts'
import { externalCssVariables, validateSystemId } from './namespace.ts'
import { normalizeDeclarations, validateDeclarations } from './normalize.ts'
import { markView } from './owner.ts'
import { createQueries } from './queries.ts'
import { responsivePairs } from './responsive.ts'
import { type StateDeclaration, validateStates } from './states.ts'
import { createTokenComposer } from './token-composer.ts'
import { validateWidths } from './widths.ts'

export type { TokenSystem }

/**
 * Define a token with its possible values and resolution function.
 *
 * @example
 * ```ts
 * const bgColor = defineToken({
 *   values: ['primary', 'secondary', 'danger'] as const,
 *   resolve: (value, tokens) => ({
 *     backgroundColor: tokens.colors[value]
 *   })
 * })
 * ```
 */
export function defineToken<
  const Values extends readonly unknown[],
  Result extends {},
  const Dynamic extends 'number' | 'string',
  const Extra extends TokenAlphaConfig & TokenTypeConfig = {},
>(
  config: Omit<TokenConfig<Values, Result>, 'resolve' | 'dynamic'> & {
    dynamic: Dynamic
    resolve: (
      value: Values[number] | (Dynamic extends 'number' ? number : string),
      tokens: Tokens,
      context?: ResolveContext,
    ) => Result
  } & Extra,
): TokenConfig<Values, Result> & Extra & { dynamic: Dynamic }
export function defineToken<
  const Values extends readonly unknown[],
  // Result type is intentionally loose - could be CSSProperties but allows custom token styles
  Result extends {},
  // Preserved so TokenStyle can see whether the token declared an alphaChannel
  // and widen its accepted values to `'value/alpha'`.
  const Extra extends TokenAlphaConfig & TokenTypeConfig = {},
>(
  config: TokenConfig<Values, Result> & Extra,
): TokenConfig<Values, Result> & Extra
export function defineToken(config: AnyTokenConfig): AnyTokenConfig {
  if (!config.properties) return config
  const fields = new Set<string>(config.properties)
  const resolve = config.resolve
  return {
    ...config,
    properties: Object.freeze([...fields]),
    resolve(value: unknown, tokens: Tokens, context?: ResolveContext) {
      const result = resolve(value, tokens, context)
      for (const field of Object.keys(result ?? {})) {
        if (!fields.has(field))
          throw new Error(
            `Toned: token resolver wrote undeclared field ${field}; update its properties footprint`,
          )
      }
      return result
    },
  }
}

/** CSS easing keywords every `easing` token accepts beside the named ones. */
const EASING_KEYWORDS = [
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
] as const

/**
 * `animation: 'none'`: every longhand at its initial value, as CSS's
 * `animation: none` writes them. Stopping only the name would keep a running
 * animation's duration, count and play state.
 */
const STOPPED = {
  animationName: 'none',
  animationDuration: '0s',
  animationTimingFunction: 'ease',
  animationDelay: '0s',
  animationIterationCount: '1',
  animationDirection: 'normal',
  animationFillMode: 'none',
  animationPlayState: 'running',
  animationTimeline: 'auto',
  animationRange: 'normal',
}

/** Every offset any of the animations declares, for the override's type. */
type AnyOffset<A> = {
  [N in keyof A]: A[N] extends { keyframes: infer K }
    ? AnimationKeyframeOffset<K>
    : never
}[keyof A]

/** Each animation checked against its own keyframes. */
type CheckedAnimations<A> = {
  [N in keyof A]: A[N] extends { keyframes: infer K }
    ? AnimationDefinition<K>
    : AnimationDefinition
}

/**
 * Declare the system's animations: composite tokens referenced by name, like
 * typography. Each is keyframes plus the timing that compiles into its class,
 * and what reduced motion does with it, which every animation must say:
 * `'none'`, `'end'`, `{ at: '<offset>%' }` or `'keep'` (see `ReducedMotion`).
 *
 * The build emits `@keyframes` for each from the system alone, and redefines
 * them under `prefers-reduced-motion: reduce` by mode. Native plays the same
 * keyframes through `@toned/core/motion`.
 *
 * Returned tokens, gathered in `tokens`:
 * - `animation`: a declared name, or `'none'` to stop one;
 * - `reducedMotion`: a part's override of the animation's mode, written in the
 *   same block as `animation`;
 * - `duration` and `delay`: a named duration (`durations`) or milliseconds;
 * - `easing`: a named easing (`easings`) or a CSS easing keyword;
 * - `range`: the scroll range a timeline animation plays over, written per
 *   part (`'calc(var(--i) * 1svh) calc(8svh + var(--i) * 1svh)'`).
 *
 * A part composes them, later fields overriding the animation's own timing:
 * `{ animation: 'fade', duration: 'slow', easing: 'emphasized', delay: 120 }`.
 *
 * @example
 * ```ts
 * const motion = defineAnimations({
 *   'fade-in': {
 *     keyframes: { from: { opacity: 0 }, to: { opacity: 1 } },
 *     duration: 200,
 *     reducedMotion: 'end',
 *   },
 * })
 * const system = defineSystem({
 *   id: 'app',
 *   tokens: { ...tokens, ...motion.tokens },
 *   conditions: { animations: motion.animations },
 * })
 * ```
 */
export function defineAnimations<
  // Loose, so each animation's own keyframes are inferred; CheckedAnimations
  // then checks its reducedMotion against them.
  // oxlint-disable-next-line typescript/no-explicit-any -- any keyframes shape
  const A extends Record<string, AnimationDefinition<any>>,
  const D extends Record<string, number> = {},
  const E extends Record<string, string> = {},
>(
  animations: A & CheckedAnimations<A>,
  options: { durations?: D; easings?: E } = {},
) {
  validateAnimations(animations)
  const definitions = animations as Record<string, AnimationDefinition>
  const durations = (options.durations ?? {}) as Record<string, number>
  const easings = (options.easings ?? {}) as Record<string, string>
  const names = Object.keys(animations)
  const keyframes = keyframesNames(definitions)
  // Runtime values also carry every override a part can fold in
  // (`pulse~keep`); the type admits only the names and 'none'.
  const folded = names.flatMap((name) =>
    overrideModes(definitions[name]!, name).map((mode) =>
      overrideValue(name, mode),
    ),
  )
  const animation = defineToken({
    values: [...names, 'none', ...folded] as unknown as readonly (
      | (keyof A & string)
      | 'none'
    )[],
    resolve: (value) => {
      if (value === 'none') return STOPPED
      const [name, slug] = (value as string).split('~') as [string, string?]
      const def = definitions[name]!
      const mode = slug
        ? overrideModes(def, name).find((m) => modeSlug(m) === slug)!
        : undefined
      const played = keyframes.get(name) ?? name
      return {
        animationName: mode
          ? `var(${overrideVariable(played, mode)}, toned_${played})`
          : `toned_${played}`,
        ...(def.duration !== undefined && {
          animationDuration: cssTime(def.duration),
        }),
        ...(def.easing !== undefined && {
          animationTimingFunction: def.easing,
        }),
        ...(def.delay !== undefined && {
          animationDelay: cssTime(def.delay),
        }),
        ...(def.iterations !== undefined && {
          animationIterationCount: String(def.iterations),
        }),
        ...(def.direction !== undefined && {
          animationDirection: def.direction,
        }),
        ...(def.fillMode !== undefined && {
          animationFillMode: def.fillMode,
        }),
        ...(def.timeline !== undefined && {
          animationTimeline: def.timeline,
        }),
        ...(def.range !== undefined && { animationRange: def.range }),
      }
    },
  })
  const reducedMotion = defineToken({
    // A part's override is folded into `animation` when its sheet is built
    // (foldReducedMotion), so the token itself never resolves.
    values: [] as unknown as readonly (
      | 'none'
      | 'end'
      | 'keep'
      | { readonly at: AnyOffset<A> }
    )[],
    resolve: (value): Record<string, never> =>
      fail(
        `reducedMotion ${typeof value === 'string' ? `'${value}'` : JSON.stringify(value)} has no animation beside it; write it in the same block as animation: '<name>'`,
      ),
  })
  const duration = defineToken({
    values: Object.keys(durations) as unknown as readonly (
      | (keyof D & string)
      | number
    )[],
    dynamic: 'number',
    resolve: (value) => ({
      animationDuration: cssTime(
        typeof value === 'number' ? value : durations[value]!,
      )!,
    }),
  })
  const delay = defineToken({
    values: Object.keys(durations) as unknown as readonly (
      | (keyof D & string)
      | number
    )[],
    dynamic: 'number',
    resolve: (value) => ({
      animationDelay: cssTime(
        typeof value === 'number' ? value : durations[value]!,
      )!,
    }),
  })
  const easing = defineToken({
    values: [...Object.keys(easings), ...EASING_KEYWORDS] as (
      | (keyof E & string)
      | (typeof EASING_KEYWORDS)[number]
    )[],
    resolve: (value) => ({
      animationTimingFunction: easings[value] ?? value,
    }),
  })
  const range = defineToken({
    values: [] as unknown as readonly string[],
    dynamic: 'string',
    resolve: (value) => ({ animationRange: value }),
  })
  const role = (token: object, animationRole: AnimationRole) =>
    Object.assign(token, { animationRole })
  role(animation, 'animation')
  role(reducedMotion, 'reducedMotion')
  return {
    animations: animations as A,
    animation,
    reducedMotion,
    duration,
    delay,
    easing,
    range,
    /** Every animation token, to spread into a system's `tokens`. */
    tokens: { animation, reducedMotion, duration, delay, easing, range },
  }
}

const fail = (message: string): never => {
  throw new Error(`Toned: ${message}`)
}

/**
 * Define a unit resolver for custom value transformations.
 *
 * @example
 * ```ts
 * const spacing = defineUnit((value: number, tokens) =>
 *   value * tokens.baseSpacing
 * )
 * ```
 */
export function defineUnit<T>(
  resolver: (value: T, tokens: Tokens) => number | string | undefined,
) {
  return resolver
}

/** Each legacy token must be a token config; anything else (a descriptor's
 *  `id`) fails the legacy overload, so a descriptor reaches its own. */
type LegacyTokens<S> = {
  [K in keyof S]: S[K] extends AnyTokenConfig ? unknown : never
}
type TokenRecord<S> = S extends Record<string, AnyTokenConfig> ? S : never

/**
 * The record form of `responsiveTokens` names tokens of this system and
 * conditions it declares (system/responsive.ts); the legacy list is unchecked.
 */
type DeclaredResponsivePairs<S, C> = C extends {
  responsiveTokens: infer R extends Readonly<Record<string, readonly string[]>>
}
  ? R extends readonly unknown[]
    ? unknown
    : {
        responsiveTokens: {
          [T in keyof R]: T extends keyof S
            ? readonly (C extends { breakpoints: { __breakpoints: infer B } }
                ? keyof B & string
                : never)[]
            : never
        }
      }
  : unknown

/**
 * Define a complete token system with all tokens and optional configuration.
 *
 * Returns an object with:
 * - `tokens` - The token definitions
 * - `q` - The typed query builder for the system's conditions
 * - `stylesheet` - Function to create stylesheets with variants support
 * - `style` - Pure declaration helper for a single part
 * - `t` - Function for inline token styles
 * - `exec` - Low-level resolver from token styles to output props
 *
 * The descriptor form (`id`, `tokens`, `conditions`) is canonical; the
 * `defineSystem(tokens, config)` overload remains for compatibility.
 *
 * @example
 * ```ts
 * const { stylesheet, t } = defineSystem({
 *   id: 'app',
 *   tokens: { bgColor, textColor, padding },
 *   conditions: { media: { sm: 640, md: 768, lg: 1024 } },
 * })
 * ```
 */
export function defineSystem<const S, const C extends SystemOptions = {}>(
  system: S & LegacyTokens<S>,
  config?: C & NoInfer<DeclaredResponsivePairs<S, C>>,
): TokenSystem<TokenRecord<S> & C, C>
// The descriptor overload is last so that, when a descriptor is refused,
// the compiler reports its error (it reports the last overload) rather than
// the legacy signature's. The legacy `S` is unconstrained, and checked by
// `LegacyTokens` instead, so it gives an inline `defineToken` no contextual
// type: a constraint of `AnyTokenConfig` would type each `resolve` value `any`.
export function defineSystem<
  const S extends Record<string, AnyTokenConfig>,
  const C extends SystemOptions = {},
  const T extends readonly Target[] = never,
  const E extends readonly string[] = readonly [],
  const P extends readonly PseudoElementFamily[] = readonly [],
>(
  definition: SystemDefinition<S, C, T, E, P>,
): TokenSystem<
  S &
    C &
    DefaultSystemKind &
    SystemTargets<T> &
    NamespacedVariables<E[number]> &
    DrawnPseudoElements<P[number]>,
  C
>
export function defineSystem<
  const S extends Record<string, AnyTokenConfig>,
  const C extends SystemOptions = {},
>(input: S | SystemDefinition<S, C>, legacyConfig?: C): TokenSystem<S & C, C> {
  const descriptor =
    typeof input['id'] === 'string' && 'tokens' in input
      ? (input as SystemDefinition<S, C>)
      : undefined
  const system = descriptor
    ? immutableSnapshot(descriptor.tokens)
    : (input as S)
  const config = descriptor
    ? (fixedConditions({
        ...descriptor.conditions,
        ...(descriptor.layout ? { layoutContext: descriptor.layout } : {}),
        ...(descriptor.pseudoElements
          ? { pseudoElements: pseudoElementFamilies(descriptor.pseudoElements) }
          : {}),
        ...(descriptor.externalCssVariables
          ? {
              externalCssVariables: externalCssVariables(
                descriptor.externalCssVariables,
              ),
            }
          : {}),
      }) as C)
    : immutableSnapshot(legacyConfig)
  const id = descriptor ? validateSystemId(descriptor.id) : undefined
  const targets = descriptor?.targets && validateTargets(descriptor.targets)
  const declaredConditions = config as
    | { states?: Record<string, StateDeclaration>; contexts?: Contexts }
    | undefined
  validateStates(declaredConditions?.states)
  validateContexts(declaredConditions?.contexts, declaredConditions?.states)
  validateWidths(
    (config as SystemOptions | undefined)?.widths,
    (config as SystemOptions | undefined)?.containers,
  )
  for (const key of Object.keys(system)) {
    if (
      /^[$@:]/.test(key) ||
      [
        'layoutContext',
        'media',
        'breakpoints',
        'containers',
        'states',
        'contexts',
        'base',
        'animations',
        'bridges',
        'responsiveTokens',
        'widths',
        'externalCssVariables',
        'pseudoElements',
      ].includes(key)
    )
      throw new Error(`Toned: reserved token name ${JSON.stringify(key)}`)
  }
  const ref: TokenSystem<S & C, C> = {
    id,
    ...(targets ? { targets } : {}),
    tokens: Object.freeze({ ...system }) as unknown as TokenSystem<
      S & C,
      C
    >['tokens'],
    themes: descriptor?.themes
      ? immutableSnapshot(descriptor.themes)
      : undefined,
    system: Object.freeze({ ...system, ...config }) as S & C,
    config,
    q: createQueries<C>(),
    usedConditions: new Set<string>(),
    // The generic builders, retyped to this system's declared names.
    style: (value) => immutableSnapshot(normalizeDeclarations(value)),
    t: createTokenComposer(
      () => ref,
      () => {
        const config = getConfig()
        return {
          tokens: config.getTokens(),
          useClassName: config.useClassName,
          platform: config.platform,
          ...resolveModes(config),
          useMedia: config.useMedia,
        }
      },
    ),
    stylesheet: (<T extends StylesheetInput<S & C, T>>(
      rules: T | ((q: TokenSystem<S & C, C>['q']) => T),
    ) => {
      const declaration = normalizeDeclarations(
        typeof rules === 'function' ? rules(ref.q) : rules,
        {
          bridges: (config as SystemOptions | undefined)?.bridges,
          contexts: (config as SystemOptions | undefined)?.contexts,
        },
      )
      if (id) validateDeclarations(declaration, config ?? {})
      return createStylesheet(ref as TokenSystem<AnyDeclaration>, declaration)
    }) as StylesheetType<S & C>,
    exec: createCssExecutor(system, config, id),
  }
  // Refuse a responsive pair naming no token or condition at definition.
  responsivePairs(ref.system as Parameters<typeof responsivePairs>[0])

  return ref
}

/** The targets a view of `S` may declare: inside the ones `S` declares, or any. */
type ViewTarget<S> = [TargetsOf<S>] extends [never] ? Target : TargetsOf<S>

/**
 * The same system, seen by code that only the given renderers read. A web app
 * sharing a web-and-native system writes web CSS in `$style` through
 * `withTargets(system, ['web'])` instead of a `'@platform web'` block per part.
 *
 * The view shares everything with its system: tokens, conditions, `q`, `t` and
 * the build. Its sheets belong to the system, so the system's renderers render
 * them, `buildStyles` gives the same output, and the classes are the same. Only
 * the style types narrow, and a renderer made from the view refuses a target
 * it did not declare. A view of a system that declares `targets` stays inside
 * them.
 *
 * @example
 * ```ts
 * export const daylightWeb = withTargets(daylight, ['web'])
 * daylightWeb.stylesheet({ Root: { gap: 2, $style: { cursor: 'pointer' } } })
 * ```
 */
export function withTargets<
  S extends TokenStyleDeclaration,
  C extends SystemOptions,
  const T extends readonly ViewTarget<S>[],
>(
  system: TokenSystem<S, C>,
  targets: T,
): TokenSystem<S & Targeted<T[number]>, C> {
  const declared = validateTargets(targets)
  if (system.targets)
    for (const target of declared)
      if (!system.targets.includes(target))
        throw new Error(
          `Toned: withTargets: '${target}' is not a target of system '${system.id ?? 'legacy'}', which declares ${system.targets.map((t) => `'${t}'`).join(', ')}`,
        )
  return Object.freeze(
    markView({ ...system, targets: declared }, system),
  ) as unknown as TokenSystem<S & Targeted<T[number]>, C>
}

/** A declared target list: known names, each once, at least one; frozen. */
function validateTargets(targets: readonly string[]): readonly Target[] {
  if (!Array.isArray(targets) || !targets.length)
    throw new Error(
      `Toned: targets is empty; declare at least one of ${TARGETS_LIST.map((t) => `'${t}'`).join(', ')}, or omit targets`,
    )
  const seen = new Set<string>()
  for (const target of targets) {
    if (!TARGETS_LIST.includes(target as Target))
      throw new Error(
        `Toned: unknown target '${target}'; targets are ${TARGETS_LIST.map((t) => `'${t}'`).join(', ')}`,
      )
    if (seen.has(target))
      throw new Error(`Toned: target '${target}' is declared twice`)
    seen.add(target)
  }
  return Object.freeze([...targets]) as readonly Target[]
}

/** A descriptor's `pseudoElements`, checked against the families core draws. */
function pseudoElementFamilies(
  families: readonly string[],
): readonly PseudoElementFamily[] {
  for (const family of families)
    if (!(PSEUDO_ELEMENT_FAMILIES as readonly string[]).includes(family))
      throw new Error(
        `Toned: unknown pseudo element family '${family}'; core draws ${PSEUDO_ELEMENT_FAMILIES.map((f) => `'${f}'`).join(', ')}`,
      )
  return Object.freeze([...new Set(families)]) as readonly PseudoElementFamily[]
}
