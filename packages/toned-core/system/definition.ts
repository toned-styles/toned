import type { PseudoElementFamily } from '../core/pseudo-elements.ts'
import type { LayoutContext, LogicalLength } from '../core/values.ts'
import { isLogicalLength } from '../core/values.ts'
import type {
  AnimationInput,
  Breakpoints,
  BridgeConfig,
  ResponsiveTokens,
} from '../types/index.ts'
import type { Target } from '../types/targets.ts'
import type { NativeAnimations } from '../types/tokens.ts'
import { immutableSnapshot } from '../utils/immutable.ts'
import { isMediaCondition, type MediaCondition } from '../utils/media-query.ts'
import type { Contexts } from './contexts.ts'
import type { StateDeclaration } from './states.ts'
import type { SystemTheme } from './theme-types.ts'
import type { DeclaredWidths } from './widths.ts'

export type { MediaCondition } from '../utils/media-query.ts'

export type SystemOptions = {
  layoutContext?: LayoutContext
  /**
   * Canonical named viewport thresholds in fixed logical pixels, and named web
   * media conditions written as a parenthesised query, e.g.
   * `motionless: '(prefers-reduced-motion: reduce)'`. A raw condition is web
   * only: native refuses it unless the host declares it.
   */
  media?: Record<
    string,
    number | (LogicalLength & { unit: 'dp' }) | MediaCondition
  >
  // oxlint-disable-next-line typescript/no-explicit-any -- matches TokenStyleDeclaration.breakpoints, which keeps the key set open
  breakpoints?: Breakpoints<any>
  animations?: Record<string, AnimationInput>
  bridges?: Record<string, BridgeConfig>
  states?: Record<string, StateDeclaration>
  /**
   * Context markers (system/contexts.ts): each context's values and the
   * provider states descendants may read, `{ card: { states: ['hover'] } }`.
   */
  contexts?: Contexts
  /** See `TokenStyleDeclaration.responsiveTokens`. */
  responsiveTokens?: ResponsiveTokens
  /** See `TokenStyleDeclaration.containers`. */
  containers?: Record<
    string,
    Record<string, number | string | (LogicalLength & { unit: 'dp' })>
  >
  /** See `TokenStyleDeclaration.base` — px per numeric unit (default 4). */
  base?: number
  /**
   * Unnamed width thresholds the sheets may write at the use site, in fixed
   * logical pixels: `widths: { media: [600], containers: { card: [300] } }`
   * admits `q.media(dp(600))` and `q.container('card', dp(300))`. The build
   * reads only the system, so a width gets CSS only when it is listed here
   * (or named in `media` / `containers`). See system/widths.ts.
   */
  widths?: DeclaredWidths
  externalCssVariables?: readonly string[]
  /** See `SystemDefinition.pseudoElements`. */
  pseudoElements?: readonly PseudoElementFamily[]
}
/** Portable named query thresholds are fixed logical lengths. Legacy systems
 * retain their explicit CSS/string and spacing-step interpretation. */
type FixedConditions<C> = {
  [K in keyof C]: K extends 'breakpoints'
    ? C[K] extends { __breakpoints: infer B }
      ? {
          __breakpoints: {
            [N in keyof B]: B[N] extends
              | number
              | (LogicalLength & { unit: 'dp' })
              | MediaCondition
              ? B[N]
              : never
          }
        }
      : never
    : K extends 'containers'
      ? {
          [N in keyof C[K]]: {
            [Step in keyof C[K][N]]: C[K][N][Step] extends
              | number
              | LogicalLength
              ? C[K][N][Step]
              : never
          }
        }
      : C[K]
}

export function fixedConditions<C extends SystemOptions>(
  conditions: C | undefined,
): C | undefined {
  if (!conditions) return conditions
  if (conditions.layoutContext) {
    const { direction, writingMode } = conditions.layoutContext
    if (direction !== undefined && !['ltr', 'rtl'].includes(direction))
      throw new Error('Toned: unsupported layout direction')
    if (
      writingMode !== undefined &&
      !['horizontal-tb', 'vertical-rl', 'vertical-lr'].includes(writingMode)
    )
      throw new Error('Toned: unsupported layout writing mode')
  }
  const fixed = (value: unknown, path: string): number => {
    if (isLogicalLength(value) && value.unit === 'dp') value = value.value
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      throw new Error(
        `Toned: ${path} must be a fixed nonnegative logical-pixel threshold; rem, variables and themeable spacing are not portable`,
      )
    return value
  }
  if (conditions.media && conditions.breakpoints)
    throw new Error('Toned: declare media or legacy breakpoints, not both')
  const widths = conditions.media ?? conditions.breakpoints?.__breakpoints
  const breakpoints = widths && {
    __breakpoints: Object.fromEntries(
      Object.entries(widths).map(([name, value]) => [
        name,
        isMediaCondition(value) ? value : fixed(value, `media.${name}`),
      ]),
    ),
  }
  // Canonical px literals survive the legacy evaluator's spacing multiplier.
  // The compiler and the native evaluator therefore read the identical value.
  const containers =
    conditions.containers &&
    Object.fromEntries(
      Object.entries(conditions.containers).map(([name, steps]) => [
        name,
        Object.fromEntries(
          Object.entries(steps).map(([step, value]) => [
            step,
            `${fixed(value, `container.${name}.${step}`)}px`,
          ]),
        ),
      ]),
    )
  return immutableSnapshot({
    ...conditions,
    ...(breakpoints ? { breakpoints } : {}),
    ...(containers ? { containers } : {}),
  }) as C
}
/** On a native target, each animation's keyframes are the portable vocabulary. */
type NativeAnimationCheck<C, T extends readonly Target[]> = [T] extends [never]
  ? unknown
  : 'native' extends T[number]
    ? [C] extends [{ animations: infer A }]
      ? { animations: NativeAnimations<A> }
      : unknown
    : unknown

export type SystemDefinition<
  S,
  C,
  T extends readonly Target[] = readonly Target[],
  E extends readonly string[] = readonly string[],
  P extends readonly PseudoElementFamily[] = readonly PseudoElementFamily[],
> = {
  id: string
  /**
   * The renderers this system is rendered by. A part's `$style` is typed as
   * what every declared target supports (`['web']`: plain CSS), and a
   * renderer for an undeclared target throws. Omitted: the portable style,
   * the same as `['web', 'native']`, and every renderer is allowed.
   */
  targets?: T
  /**
   * Explicit references to application-owned CSS variables; all others remain
   * namespaced. A `var()` in `$style` must name one of these or a variable
   * the system owns (one a sheet sets, or core's `--toned-*`): any other name
   * is a type error, where the value is a literal, and throws in development.
   */
  externalCssVariables?: E
  /**
   * The pseudo element families this system draws beyond `::before` and
   * `::after`: `['scroll-button', 'scroll-marker', 'scroll-marker-group']`
   * for a CSS carousel. Each adds a rule per field to the build, so a system
   * declares only what its pages use.
   */
  pseudoElements?: P
  layout?: LayoutContext
  tokens: S
  conditions?: C & FixedConditions<C> & NoInfer<NativeAnimationCheck<C, T>>
  themes?: Readonly<Record<string, SystemTheme<NoInfer<S>>>>
}
