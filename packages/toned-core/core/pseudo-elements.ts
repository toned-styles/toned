import { camelToKebab } from '../utils/css.ts'
import { resolveConfiguredToken } from './resolve.ts'

/**
 * A part's `'::before'` and `'::after'` blocks style the generated box of the
 * part's own element. The compiler lifts each one into a virtual part named
 * `<host>$$<pseudo>`, which keeps the conditions it was written under and reads
 * every state on the host, so `':hover': { '::after': … }` and
 * `'::after': { ':hover': … }` mean the host's hover.
 *
 * The CSS backend resolves a virtual part with no atomic classes and folds it
 * into its host: each field becomes the host parameter
 * `--toned-<pseudo>-<field>` with the marker class `toned-<pseudo>-<field>`,
 * and the generated rule `.toned-<pseudo>-<field>::<pseudo>{<field>:var(…)}`
 * draws it. A field the host does not set reads an invalid variable, so the
 * pseudo element keeps its default and, without `content`, is not drawn. A
 * native host has no pseudo elements and drops the blocks.
 */
/**
 * The pseudo elements a part may style, by the key it writes. `name` is the
 * pseudo element's name in its virtual part, host parameter and marker class,
 * so it stays a plain identifier; `selector` is what the generated rule
 * appends to the marker. Every entry so far reads its states on the host
 * (`.host:hover::after`); a pseudo element with states of its own would
 * declare them on its entry.
 */
export interface PseudoElementSpec {
  readonly key: string
  readonly name: string
  readonly selector: string
}

export const PSEUDO_ELEMENTS: readonly PseudoElementSpec[] = Object.freeze([
  { key: '::before', name: 'before', selector: '::before' },
  { key: '::after', name: 'after', selector: '::after' },
])

/** A pseudo element's name, as `PSEUDO_ELEMENTS` gives it. */
export type PseudoElement = string

const byKey = new Map(PSEUDO_ELEMENTS.map((spec) => [spec.key, spec]))
const byName = new Map(PSEUDO_ELEMENTS.map((spec) => [spec.name, spec]))

const SEPARATOR = '$$'

/** `'::before'` → `'before'`; a key that names no pseudo element → undefined. */
export const pseudoElementKey = (key: string): PseudoElement | undefined =>
  byKey.get(key)?.name

export const pseudoPart = (host: string, pseudo: PseudoElement): string =>
  `${host}${SEPARATOR}${pseudo}`

/** The host and pseudo element of a virtual part, or undefined for a real part. */
export function splitPseudoPart(
  part: string,
): { host: string; pseudo: PseudoElement } | undefined {
  const at = part.lastIndexOf(SEPARATOR)
  if (at <= 0) return undefined
  const pseudo = part.slice(at + SEPARATOR.length)
  return byName.has(pseudo) ? { host: part.slice(0, at), pseudo } : undefined
}

/** The part whose element a condition reads: the host of a virtual part. */
export const hostPart = (part: string): string =>
  splitPseudoPart(part)?.host ?? part

/** A field's name in the host parameter and marker class: `backgroundColor`
 * → `background-color`; a custom property `--x` → `-x`. */
export const pseudoFieldName = (field: string): string =>
  camelToKebab(field).replace(/^--/, '-')

export const pseudoMarker = (pseudo: PseudoElement, field: string): string =>
  `toned-${pseudo}-${pseudoFieldName(field)}`

export const pseudoParameter = (pseudo: PseudoElement, field: string): string =>
  `--${pseudoMarker(pseudo, field)}`

/** A field a pseudo element can take: one a token value generates, other than
 * a bridge parameter, which styles its bridge's selector and not this box. */
export const pseudoElementField = (field: string): boolean =>
  !field.startsWith('--toned-b-')

const buildTokens = new Proxy(Object.create(null), {
  get: (_target, prop: string) => `var(--${prop})`,
  getOwnPropertyDescriptor: (_target, prop) =>
    typeof prop === 'string'
      ? { configurable: true, enumerable: true, value: `var(--${prop})` }
      : undefined,
})

const DYNAMIC_SAMPLES = { number: 0, string: '0' } as const

/** The pseudo element fields one token value resolves to on the web, or
 * none when its resolver refuses the value. */
export function pseudoValueFields(
  declaration: Readonly<Record<string, unknown>>,
  token: string,
  value: unknown,
  canonicalFields: boolean,
): readonly string[] {
  const config = declaration[token]
  if (!config || typeof config !== 'object' || !('resolve' in config)) return []
  const layout = (declaration as { layoutContext?: object }).layoutContext
  const sample =
    value instanceof Number || value instanceof String ? value.valueOf() : value
  let result: Record<string, unknown> | undefined
  try {
    result = resolveConfiguredToken(
      config as Parameters<typeof resolveConfiguredToken>[0],
      sample,
      buildTokens,
      { ...layout, platform: 'web', canonicalFields },
    )
  } catch {
    return []
  }
  return Object.keys(result ?? {}).filter(pseudoElementField)
}

const fieldSets = [
  new WeakMap<object, ReadonlySet<string>>(),
  new WeakMap<object, ReadonlySet<string>>(),
] as const

/**
 * The fields `generate()` writes a pseudo element rule for: every field a
 * token value resolves to on the web, a runtime input sampled by its boxed
 * value's primitive or, for a token declared `dynamic`, by its input type. A pseudo element block that sets any other field is
 * refused rather than drawn without a rule.
 */
export function pseudoElementFields(
  declaration: Readonly<Record<string, unknown>>,
  canonicalFields: boolean,
): ReadonlySet<string> {
  const cache = fieldSets[canonicalFields ? 1 : 0]
  const known = cache.get(declaration)
  if (known) return known
  const fields = new Set<string>()
  const layout = (declaration as { layoutContext?: object }).layoutContext
  for (const key in declaration) {
    const token = declaration[key] as
      | {
          values?: readonly unknown[]
          resolve?: unknown
          dynamic?: 'number' | 'string'
        }
      | undefined
    if (!token || typeof token !== 'object') continue
    if (!('values' in token) || !('resolve' in token)) continue
    // A token open to runtime input is sampled by its input type too: its
    // listed values may be none.
    const samples = [
      ...(token.values ?? []),
      ...(token.dynamic ? [DYNAMIC_SAMPLES[token.dynamic]] : []),
    ]
    for (const value of samples) {
      // A boxed value stands for any runtime input; its primitive is a
      // sample that names the fields such an input resolves to.
      const sample =
        value instanceof Number || value instanceof String
          ? value.valueOf()
          : value
      let result: Record<string, unknown> | undefined
      try {
        result = resolveConfiguredToken(
          token as Parameters<typeof resolveConfiguredToken>[0],
          sample,
          buildTokens,
          { ...layout, platform: 'web', canonicalFields },
        )
      } catch {
        // A resolver that refuses the sample names no fields by it.
        continue
      }
      for (const field in result ?? {})
        if (pseudoElementField(field)) fields.add(field)
    }
  }
  cache.set(declaration, fields)
  return fields
}
