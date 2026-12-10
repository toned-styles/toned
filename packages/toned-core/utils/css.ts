/**
 * CSS utility functions.
 *
 * @module utils/css
 */
import { unitlessNumbers } from './unitlessNumbers.ts'

const camelToKebabRe = /([a-z0-9]|(?=[A-Z]))([A-Z])/g
const MAX_KEBAB_NAMES = 1024
const kebabNames = new Map<string, string>()

/**
 * Convert camelCase to kebab-case.
 *
 * @example
 * ```ts
 * camelToKebab('backgroundColor') // 'background-color'
 * camelToKebab('WebkitTransform') // '-webkit-transform'
 * ```
 */
export function camelToKebab(str: string): string {
  let kebab = kebabNames.get(str)
  if (kebab === undefined) {
    kebab = str.replace(camelToKebabRe, '$1-$2').toLowerCase()
    // Property names are a small, repeated set; arbitrary custom names reset
    // the memo instead of growing it.
    if (kebabNames.size >= MAX_KEBAB_NAMES) kebabNames.clear()
    kebabNames.set(str, kebab)
  }
  return kebab
}

/** The parameter custom property one bridge reads for one CSS property. */
export function bridgeVarName(bridge: string, cssProp: string): string {
  return `--toned-b-${camelToKebab(bridge)}-${camelToKebab(cssProp)}`
}

/**
 * Apply the implicit `px` unit that a bare number carries in a style object.
 *
 * Style maps are shared between web and React Native, so a length is written as
 * a number — `{ padding: 8 }`. On web that only renders because whoever writes
 * the value appends `px`; `8` on its own is an invalid length. Anything that
 * turns a style value into CSS text has to apply the same rule, so it lives
 * here rather than at each of those points.
 *
 * Non-numbers pass through untouched, which covers values that already carry a
 * unit, `var()` chains, and keywords. So do custom properties, whose value is
 * arbitrary text rather than a typed length.
 *
 * @example
 * ```ts
 * withCssUnit('padding', 8)    // '8px'
 * withCssUnit('opacity', 0.5)  // 0.5   — unitless property
 * withCssUnit('padding', '1em') // '1em' — already has a unit
 * withCssUnit('--gap', 8)      // 8     — custom property
 * ```
 */
export function withCssUnit(cssProp: string, value: unknown): unknown {
  return typeof value === 'number' &&
    !cssProp.startsWith('--') &&
    !unitlessNumbers.has(cssProp)
    ? `${value}px`
    : value
}
