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
 * appends to the marker. `::before` and `::after` read every state on the
 * host (`.host:hover::after`).
 *
 * A scroll button or scroll marker has states of its own: inside its block,
 * `':disabled'` is the button's, not the host's. Each own state is an entry
 * of its own (`scroll-button--disabled`, selector
 * `::scroll-button(*):disabled`) whose `base` is the stateless entry, and a
 * direction (`::scroll-button(left)`) is one whose base is `(*)`. An entry's
 * conditional value falls back to its base's value, and its rule keeps the
 * selector's specificity, so `(*):disabled` beats `(left)` as in CSS. The
 * entries are listed in cascade order: a later rule wins at equal
 * specificity.
 *
 * `family` names the opt-in: a system lists the families it draws in
 * `pseudoElements`, so a system that does not draw a carousel neither
 * generates nor accepts their rules. `::before` and `::after` need none.
 */
export interface PseudoElementSpec {
  readonly key: string
  readonly name: string
  readonly selector: string
  readonly family?: PseudoElementFamily
  /** The entry a conditional value falls back to. */
  readonly base?: string
  /** An own state's key inside the base's block, `':disabled'`. */
  readonly state?: string
}

/** The pseudo element families a system opts into with `pseudoElements`. */
export const PSEUDO_ELEMENT_FAMILIES = [
  'scroll-button',
  'scroll-marker',
  'scroll-marker-group',
] as const

export type PseudoElementFamily = (typeof PSEUDO_ELEMENT_FAMILIES)[number]

const SCROLL_DIRECTIONS = [
  'left',
  'right',
  'up',
  'down',
  'inline-start',
  'inline-end',
  'block-start',
  'block-end',
] as const

/** The states a stateful pseudo element has of its own, in cascade order. */
export const PSEUDO_ELEMENT_STATES = {
  'scroll-button': ['hover', 'focus', 'focus-visible', 'active', 'disabled'],
  'scroll-marker': ['hover', 'focus-visible', 'target-current'],
} as const satisfies Partial<Record<PseudoElementFamily, readonly string[]>>

const stateEntries = (
  base: PseudoElementSpec,
  family: keyof typeof PSEUDO_ELEMENT_STATES,
): PseudoElementSpec[] =>
  PSEUDO_ELEMENT_STATES[family].map((state) => ({
    key: `${base.key}:${state}`,
    name: `${base.name}--${state}`,
    selector: `${base.selector}:${state}`,
    family,
    base: base.name,
    state: `:${state}`,
  }))

const scrollButton: PseudoElementSpec = {
  key: '::scroll-button(*)',
  name: 'scroll-button',
  selector: '::scroll-button(*)',
  family: 'scroll-button',
}
const scrollMarker: PseudoElementSpec = {
  key: '::scroll-marker',
  name: 'scroll-marker',
  selector: '::scroll-marker',
  family: 'scroll-marker',
}

export const PSEUDO_ELEMENTS: readonly PseudoElementSpec[] = Object.freeze([
  { key: '::before', name: 'before', selector: '::before' },
  { key: '::after', name: 'after', selector: '::after' },
  {
    key: '::scroll-marker-group',
    name: 'scroll-marker-group',
    selector: '::scroll-marker-group',
    family: 'scroll-marker-group',
  },
  scrollButton,
  ...SCROLL_DIRECTIONS.map((direction) => ({
    key: `::scroll-button(${direction})`,
    name: `scroll-button-${direction}`,
    selector: `::scroll-button(${direction})`,
    family: 'scroll-button' as const,
    base: scrollButton.name,
  })),
  ...stateEntries(scrollButton, 'scroll-button'),
  scrollMarker,
  ...stateEntries(scrollMarker, 'scroll-marker'),
])

/** A pseudo element's name, as `PSEUDO_ELEMENTS` gives it. */
export type PseudoElement = string

const byKey = new Map(
  PSEUDO_ELEMENTS.filter((spec) => !spec.state).map((spec) => [spec.key, spec]),
)
const byName = new Map(PSEUDO_ELEMENTS.map((spec) => [spec.name, spec]))

/** The registry entry of a pseudo element name. */
export const pseudoElementSpec = (
  name: PseudoElement,
): PseudoElementSpec | undefined => byName.get(name)

/** The entry a key written on a part names; an own state's key names none. */
export const pseudoElementByKey = (
  key: string,
): PseudoElementSpec | undefined => byKey.get(key)

/** The own state entry `state` (`':disabled'`) names inside `name`'s block. */
export function pseudoElementState(
  name: PseudoElement,
  state: string,
): PseudoElementSpec | undefined {
  return PSEUDO_ELEMENTS.find(
    (spec) => spec.base === name && spec.state === state,
  )
}

/** Whether `name`'s block takes own states (`::scroll-button(*)`). */
export const pseudoElementHasStates = (name: PseudoElement): boolean =>
  PSEUDO_ELEMENTS.some((spec) => spec.base === name && spec.state)

/** The entries a system draws: `::before`, `::after` and its families. */
export function systemPseudoElements(
  declaration: Readonly<Record<string, unknown>>,
): readonly PseudoElementSpec[] {
  const families = (declaration as { pseudoElements?: readonly string[] })
    .pseudoElements
  return PSEUDO_ELEMENTS.filter(
    (spec) => !spec.family || families?.includes(spec.family),
  )
}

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

/** The marker for a field set to a CSS-wide keyword: its rule writes the
 * keyword itself, since one read through a custom property computes as unset. */
export const pseudoKeywordMarker = (
  pseudo: PseudoElement,
  field: string,
  keyword: string,
): string => `${pseudoMarker(pseudo, field)}--${keyword.trim().toLowerCase()}`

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
