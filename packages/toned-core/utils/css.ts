/**
 * CSS utility functions.
 *
 * @module utils/css
 */
import { unitlessNumbers } from './unitlessNumbers.ts'

const camelToKebabRe = /([a-z0-9]|(?=[A-Z]))([A-Z])/g
const MAX_KEBAB_NAMES = 1024
const kebabNames = new Map<string, string>()

const PREFIXED_FIELD = /^(?:Webkit|Moz|ms)([A-Z])/

const TRANSFORM = /^(?:-webkit-|-moz-|-ms-|Webkit|Moz|ms)?[tT]ransform$/
const INDIVIDUAL_TRANSFORM = /^(?:translate|rotate|scale)$/
const KEPT_BY_MINIFIER =
  /^(?:initial|inherit|unset|revert|revert-layer)$|\b(?:var|env)\(/

/**
 * Writes a rule's `translate`, `rotate` and `scale` so a minifier keeps them
 * apart from a `transform` the same rule sets. Lightning CSS, Vite 8's
 * minifier, folds them into the `transform` and gets it wrong:
 * `transform:none;translate:none` becomes `transform:translate(0,0)`, which
 * makes a stacking context and a containing block where there was none, and a
 * `rotate` written before `transform` is dropped. It leaves a value holding
 * `env()` as written, and `env()` with a name no browser defines computes to
 * its fallback, so the element reads the same value.
 */
export function transformsApart(
  properties: Iterable<string>,
): (property: string, value: string) => string {
  const names = [...properties]
  const folded =
    names.some((name) => TRANSFORM.test(name)) &&
    names.some((name) => INDIVIDUAL_TRANSFORM.test(name))
  return (property, value) =>
    folded &&
    INDIVIDUAL_TRANSFORM.test(property) &&
    !KEPT_BY_MINIFIER.test(value.trim())
      ? `env(toned-apart, ${value})`
      : value
}

/**
 * A style with each vendor-prefixed field (`WebkitBackdropFilter`) moved just
 * before its unprefixed form, when the style sets both. Authors write the
 * prefix first, and a minifier that merges the pair keeps only the prefixed
 * declaration when it comes second.
 */
export function prefixedFirst<S extends object>(style: S): S {
  const record = style as Record<string, unknown>
  const fields = Object.keys(record)
  const plain = (field: string) =>
    field.replace(PREFIXED_FIELD, (_, first: string) => first.toLowerCase())
  const paired = (field: string) =>
    PREFIXED_FIELD.test(field) && plain(field) in record
  if (!fields.some(paired)) return style
  const order = fields.filter((field) => !paired(field))
  for (const field of fields.filter(paired))
    order.splice(order.indexOf(plain(field)), 0, field)
  return Object.fromEntries(order.map((field) => [field, record[field]])) as S
}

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
 * The marker class a part carries when it writes a pseudo-element bridge's
 * parameter (`toned-b-scrollbar-display`): that bridge's reader selects the
 * marker, never every toned element, since matching a pseudo element can
 * change it (a matched `::-webkit-scrollbar` becomes a custom scrollbar).
 */
export const bridgeMarker = (bridge: string, cssProp: string): string =>
  bridgeVarName(bridge, cssProp).slice(2)

/** Whether a bridge styles a pseudo element of its element (`::placeholder`)
 *  rather than a descendant. */
export const isPseudoBridge = (bridge: { readonly selector: string }) =>
  bridge.selector.startsWith(':')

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
