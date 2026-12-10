/**
 * Compiled part classes. A part's conditional fields (a width, a context, a
 * state, motion) render as an inline custom-property chain, which every
 * element carrying the part repeats in its `style` attribute. A subset build
 * knows every sheet the page renders, so it resolves each part once, writes
 * the style the renderer would have put inline as one class rule, and lists
 * the rule's hash in the manifest. A renderer bound to that manifest then
 * emits the class instead of the inline style.
 *
 * Inline, each condition is a custom-property chain on the element. In a
 * class rule it is written as the CSS it stands for: the base declarations,
 * then one rule per condition (`@media`, `:hover`, an ancestor marker) in the
 * order the chain read them (see partRules). A chain reading a toggle no
 * selector states exactly stays a chain. The renderer looks the style up by
 * its content, so a style the build never rendered (other tokens, other
 * facts) stays inline. The rules come after the atomic classes, and their
 * doubled selector outranks them and any compound atomic rule, as the inline
 * style did.
 */
import { resolveCssPlan } from '../backends/css/plan.ts'
import type { CompiledPlan, Predicate } from '../core/plan.ts'
import {
  hostPart,
  PSEUDO_ELEMENTS,
  type PseudoElementSpec,
} from '../core/pseudo-elements.ts'
import { sharesProperty } from '../core/shorthands.ts'
import {
  type Contexts,
  stateSuffix,
  withinVariable,
} from '../system/contexts.ts'
import {
  isElementSelector,
  needsHover,
  type StateDeclaration,
  stateBranches,
  stateSelector,
} from '../system/states.ts'
import type { TokenSystem, Tokens } from '../types/index.ts'
import type { AnyDeclaration } from '../types/system.ts'
import { CSS_WIDE_KEYWORDS } from '../utils/css-value.ts'
import {
  camelToKebab,
  prefixedFirst,
  transformsApart,
  withCssUnit,
} from '../utils/css.ts'
import { conditionRule, isMediaCondition } from '../utils/media-query.ts'
import { plainKey } from '../utils/plain-key.ts'
import { SYMBOL_DEFAULTS } from '../utils/symbols.ts'

const kebabToCamel = (name: string) =>
  name.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase())

type Style = Readonly<Record<string, unknown>>

/** Variant combinations resolved per sheet before only its defaults are. */
const MAX_COMBINATIONS = 64

/** The class prefix of a compiled part in this system's namespace. An
 *  atom's name starts with its field, never `_`, so no atom shares it. */
export const partPrefix = (system: { id?: string }) =>
  `${system.id ? `${system.id}--` : 'toned-'}_p`

/** The class prefix of a condition several compiled parts share. */
export const sharePrefix = (system: { id?: string }) =>
  `${system.id ? `${system.id}--` : 'toned-'}_q`

/** A compiled part's class: the prefix and the part's place in the build's
 *  parts list. The CSS and the manifest come from one build, so a
 *  page must load the CSS of the build that rendered it. */
export const partClass = (prefix: string, index: number) =>
  `${prefix}${index.toString(36)}`

function fnv(text: string, seed: number): string {
  let hash = seed
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(36).padStart(7, '0')
}

/**
 * The property a style field writes. `WebkitX` and `MozX` already kebab to a
 * leading dash; only React's lower-case `msX` needs one added.
 */
const cssName = (field: string) =>
  field.startsWith('--')
    ? field
    : /^ms[A-Z]/.test(field)
      ? `-${camelToKebab(field)}`
      : camelToKebab(field)

/** The declarations React writes for a style object, in its order. */
function declarations(style: Style): string | undefined {
  let css = ''
  const apart = transformsApart(Object.keys(style))
  for (const [field, raw] of Object.entries(prefixedFirst(style))) {
    if (raw == null || typeof raw === 'boolean' || raw === '') continue
    if (typeof raw !== 'string' && typeof raw !== 'number') return undefined
    const value = apart(field, String(withCssUnit(field, raw)).trim())
    if (/[{}]/.test(value)) return undefined
    css += `${css ? ';' : ''}${cssName(field)}:${value}`
  }
  return css || undefined
}

/**
 * A part style's hash, or undefined when it cannot be compiled. With the
 * element's classes, the hash of the part that also carries its atoms.
 */
export function partHash(style: Style, className?: string): string | undefined {
  if (!declarations(style)) return undefined
  const key = plainKey(style)
  if (key === undefined) return undefined
  const text = className === undefined ? key : `${className}\0${key}`
  return `${fnv(text, 2166136261)}${fnv(text, 3735928559)}`
}

/**
 * A class other rules select the element by, which a compiled part leaves on
 * the element: the element marker `_`, the state source `_s`, a context
 * provider (`_cx_*`) and a pseudo element's field marker (`toned-*`).
 */
export function isMarkerClass(name: string, id?: string): boolean {
  if (name === '_' || name === '_s') return true
  const namespace = id ? `${id}--` : ''
  return (
    name.startsWith(`${namespace}_cx_`) || name.startsWith(`${namespace}toned-`)
  )
}

/** The classes a compiled part keeps on the element. */
export function partMarkers(className: string, id?: string): string[] {
  return className
    .split(/\s+/)
    .filter((name) => name && isMarkerClass(name, id))
}

// Longest first: `scroll-marker--hover-opacity` is the hover state's field,
// and `scroll-button-left-opacity` the left button's.
const BY_LENGTH = [...PSEUDO_ELEMENTS].sort(
  (a, b) => b.name.length - a.name.length,
)

/**
 * The pseudo element and property a channel names (`toned-before-opacity`,
 * core/pseudo-elements.ts), with the keyword a keyword marker writes, or
 * undefined for any other name. `id` is the system's namespace, if the name
 * carries it.
 */
export function pseudoChannel(
  name: string,
  id?: string,
): { spec: PseudoElementSpec; property: string; keyword?: string } | undefined {
  const namespace = id ? `${id}--` : ''
  if (!name.startsWith(`${namespace}toned-`)) return undefined
  const rest = name.slice(namespace.length + 'toned-'.length)
  const spec = BY_LENGTH.find((spec) => rest.startsWith(`${spec.name}-`))
  if (!spec) return undefined
  let field = rest.slice(spec.name.length + 1)
  const keyword = [...CSS_WIDE_KEYWORDS].find(
    (keyword) =>
      field.endsWith(`--${keyword}`) && field.length > keyword.length + 2,
  )
  if (keyword) field = field.slice(0, -keyword.length - 2)
  if (!field) return undefined
  const property = field.startsWith('-') ? `-${field}` : field
  return keyword ? { spec, property, keyword } : { spec, property }
}

/** The classes a compiled part leaves on its element: all but the pseudo
 *  element channels its own rules draw (see foldPseudo). */
export function withoutChannels(className: string, id?: string): string {
  return className
    .split(/\s+/)
    .filter((name) => {
      if (!name) return false
      const channel = pseudoChannel(name, id)
      return !channel || channel.keyword !== undefined
    })
    .join(' ')
}

/** The classes a compiled part may carry: all but the markers. */
export function partAtoms(className: string, id?: string): string[] {
  return className
    .split(/\s+/)
    .filter((name) => name && !isMarkerClass(name, id))
}

type Atom = { readonly order: number; readonly body: string }

const CLASS = /\.((?:\\.|[a-zA-Z0-9_-])+)/g
const SIMPLE = /^\.((?:\\.|[a-zA-Z0-9_-])+)$/
const unescape = (name: string) => name.replace(/\\(.)/g, '$1')

/** The index after the block or statement that starts at `from`, and the
 *  prelude and body it holds. Quotes and parentheses hold no structure. */
function block(
  css: string,
  from: number,
): { end: number; prelude: string; body?: string } {
  let depth = 0
  let open = -1
  let quote = ''
  for (let index = from; index < css.length; index++) {
    const char = css[index]!
    if (quote) {
      if (char === '\\') index++
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '\\') index++
    else if (char === ';' && depth === 0 && open < 0)
      return { end: index + 1, prelude: css.slice(from, index) }
    else if (char === '{') {
      if (open < 0) open = index
      depth++
    } else if (char === '}') {
      depth--
      if (depth === 0)
        return {
          end: index + 1,
          prelude: css.slice(from, open),
          body: css.slice(open + 1, index),
        }
    }
  }
  return { end: css.length, prelude: css.slice(from) }
}

/**
 * The atoms a part can carry, by class: a class the generated CSS writes as
 * exactly one rule of its own (`.name{…}`, outside any condition) and names in
 * no other selector. A class another rule selects (a descendant bridge, a
 * pseudo element, a media step) keeps its meaning only on the element.
 */
export function foldableAtoms(css: string): ReadonlyMap<string, Atom> {
  const mentions = new Map<string, number>()
  const simple = new Map<string, Atom>()
  let order = 0
  const walk = (text: string, plain: boolean) => {
    for (let index = 0; index < text.length;) {
      const { end, prelude, body } = block(text, index)
      index = end
      const head = prelude.replace(/\/\*[\s\S]*?\*\//g, '').trim()
      if (body === undefined || !head) continue
      if (head.startsWith('@')) {
        if (/^@(layer|media|supports|container|scope)\b/.test(head))
          walk(body, plain && head.startsWith('@layer'))
        continue
      }
      for (const match of head.matchAll(CLASS)) {
        const name = unescape(match[1]!)
        mentions.set(name, (mentions.get(name) ?? 0) + 1)
      }
      const only = SIMPLE.exec(head)
      if (plain && only)
        simple.set(unescape(only[1]!), {
          order: order++,
          body: body.trim().replace(/;$/, ''),
        })
    }
  }
  walk(css, true)
  const atoms = new Map<string, Atom>()
  for (const [name, atom] of simple)
    if (mentions.get(name) === 1) atoms.set(name, atom)
  return atoms
}

/** A declaration block's declarations, split at top-level semicolons. */
function declarationList(body: string): [string, string][] {
  const list: [string, string][] = []
  let depth = 0
  let start = 0
  for (let index = 0; index <= body.length; index++) {
    const char = body[index]
    if (char === '(') depth++
    else if (char === ')') depth--
    else if (index === body.length || (char === ';' && depth === 0)) {
      const colon = body.indexOf(':', start)
      if (colon > start && colon < index)
        list.push([
          body.slice(start, colon).trim(),
          body.slice(colon + 1, index).trim(),
        ])
      start = index + 1
    }
  }
  return list
}

const ALPHA = /var\((--[\w-]*toned-alpha-[\w-]+)\s*,/
const ALPHA_PARAMETER = /^--[\w-]*toned-alpha-/
const NUMBER = /^(?:\d+\.?\d*|\.\d+)$/
/** A colour at a fixed alpha, as the scaled forms compute it. */
const mix = (colour: string, alpha: number) =>
  `color-mix(in oklab, ${colour} ${+(alpha * 100).toFixed(4)}%, transparent)`
/** An alpha colour a style writes as one value, scaled by its parameter. */
const SCALED =
  /^rgb\(from (.+) r g b \/ calc\(alpha \* var\((--[\w-]*toned-alpha-[\w-]+), 1\)\)\)$/
/** A colour a condition paints at its own fixed alpha. */
const FIXED = /^rgb\(from (.+) r g b \/ calc\(alpha \* (\d+\.?\d*|\.\d+)\)\)$/

/**
 * The declarations a part carries for its atoms, in the order the CSS wrote
 * them. An alpha colour atom writes its colour three times, the later two
 * scaled by the property's alpha parameter. The parameter is registered
 * without inheritance and starts at 1, so on an element that never sets it
 * those two compute to the first: the part carries the first alone.
 */
function carry(atoms: readonly Atom[], style: Style): string {
  const bodies = [...atoms]
    .sort((a, b) => a.order - b.order)
    .map((atom) => declarationList(atom.body))
  const set = new Set(Object.keys(style))
  for (const list of bodies)
    for (const [property] of list)
      if (property.startsWith('--')) set.add(property)
  return bodies
    .flatMap((list) => {
      const seen = new Set<string>()
      return list.filter(([property, value]) => {
        const alpha = ALPHA.exec(value)?.[1]
        const keep = !seen.has(property) || !alpha || set.has(alpha)
        seen.add(property)
        return keep
      })
    })
    .map(([property, value]) => `${property}:${value}`)
    .join(';')
}

/**
 * A toggle as native CSS: the at-rules that hold it and the selectors the
 * element must match. A chain guard is a conjunction of toggles, so a rule
 * nests every at-rule and adds one `:where()` per selector. `:where()` adds no
 * specificity: each conditional rule ties with the part's base rule and wins
 * on order, as the later link of the chain did.
 */
type Native = {
  readonly at: readonly string[]
  readonly where: readonly string[]
  /** Each a provider the element must be or sit under, by its branches. */
  readonly within?: readonly (readonly string[])[]
}

const HOVER = '@media (hover: hover)'
const PSEUDO_STATES = [
  'hover',
  'focus',
  'focus-visible',
  'focus-within',
  'active',
]

/**
 * The native spelling of each toggle a chain can read, by its variable, for
 * the toggles whose meaning a selector states exactly (dom/generate.ts writes
 * them):
 * - a pseudo state or a declared element state holds on the element itself;
 *   one that needs `:hover` is gated on a hovering device, as its toggle is;
 * - a named media condition is its query;
 * - a context holds under any of its providers, the provider included, and a
 *   document context under the root;
 * - so do the values and states of a context any provider answers.
 * The value or state of a context its NEAREST provider answers is not a
 * descendant selector, and a container query toggles per container: their
 * chains stay.
 */
function nativeToggles(
  config: {
    readonly breakpoints?: { readonly __breakpoints?: Record<string, unknown> }
    readonly states?: Record<string, StateDeclaration>
    readonly contexts?: Contexts
  },
  id: string | undefined,
): ReadonlyMap<string, Native> {
  const variable = (name: string) => (id ? `--${id}-${name.slice(2)}` : name)
  const marker = (name: string) => (id ? `${id}--${name}` : name)
  const toggles = new Map<string, Native>()
  for (const pseudo of PSEUDO_STATES)
    toggles.set(variable(`--toned_${pseudo}`), {
      at: pseudo === 'hover' ? [HOVER] : [],
      where: [`:${pseudo}`],
    })
  for (const [alias, declaration] of Object.entries(config.states ?? {})) {
    const selector = stateSelector(declaration)
    if (isElementSelector(selector))
      toggles.set(variable(`--toned_${alias}`), {
        at: needsHover(selector) ? [HOVER] : [],
        where: [selector],
      })
  }
  for (const [key, value] of Object.entries(
    config.breakpoints?.__breakpoints ?? {},
  )) {
    if (typeof value !== 'number' && typeof value !== 'string') continue
    const condition = isMediaCondition(value)
      ? value
      : `(min-width: ${typeof value === 'number' ? `${value}px` : value})`
    toggles.set(variable(`--media-${camelToKebab(key).replace('@', '')}`), {
      at: [conditionRule(condition)],
      where: [],
    })
  }
  for (const [name, declaration] of Object.entries(config.contexts ?? {})) {
    const provider =
      declaration.root !== undefined
        ? `:root${declaration.root}`
        : `.${marker(`_cx_${name}`)}`
    const under = (...selectors: string[]) => ({
      where: [],
      within: [selectors],
    })
    toggles.set(variable(withinVariable({ name })), {
      at: [],
      ...under(provider),
    })
    if (declaration.providers !== 'any') continue
    for (const value of declaration.values ?? [])
      toggles.set(variable(withinVariable({ name, value })), {
        at: [],
        ...under(`.${marker(`_cx_${name}_${value}`)}`),
      })
    for (const state of declaration.states ?? []) {
      const selector = stateSuffix(state, config.states)
      toggles.set(variable(withinVariable({ name, state })), {
        at: needsHover(selector) ? [HOVER] : [],
        ...under(
          ...stateBranches(selector).map((branch) => `${provider}${branch}`),
        ),
      })
    }
  }
  return toggles
}

/** `var(NAME, FALLBACK)` or `var(NAME)`, split at its top-level comma. */
function splitVar(
  value: string,
): { name: string; fallback?: string } | undefined {
  if (!value.startsWith('var(') || !value.endsWith(')')) return undefined
  let depth = 0
  for (let index = 4; index < value.length; index++) {
    const char = value[index]
    if (char === '(') depth++
    else if (char === ')') {
      if (depth === 0)
        return index === value.length - 1
          ? { name: value.slice(4, index).trim() }
          : undefined
      depth--
    } else if (char === ',' && depth === 0) {
      const fallback = value.slice(index + 1, -1).trim()
      return { name: value.slice(4, index).trim(), fallback }
    }
  }
  return undefined
}

const RULE = /^--[\w-]*toned-rule-(\d+)-/
const PREDICATE = /^--[\w-]*toned-predicate-/
const GUARD = /^var\((--[\w-]+)\)\s*/

/** The toggles a guard reads, through its conjunction parameters. */
function guardToggles(
  text: string,
  style: Style,
  toggles: ReadonlyMap<string, Native>,
): { natives: Native[]; rest: string } | undefined {
  const natives: Native[] = []
  let rest = text
  for (let match = GUARD.exec(rest); match; match = GUARD.exec(rest)) {
    const name = match[1]!
    const toggle = toggles.get(name)
    if (toggle) natives.push(toggle)
    else if (PREDICATE.test(name) && typeof style[name] === 'string') {
      const inner = guardToggles(style[name] as string, style, toggles)
      if (!inner || inner.rest.trim()) return undefined
      natives.push(...inner.natives)
    } else break
    rest = rest.slice(match[0].length)
  }
  return natives.length ? { natives, rest } : undefined
}

type Link = { order: number; native: Native; field: string; value: string }

/** A field's chain as its base value and its links, outermost last, or
 *  undefined when a link reads a toggle CSS cannot select. */
function lowerChain(
  value: string,
  field: string,
  style: Style,
  toggles: ReadonlyMap<string, Native>,
): { base: string; links: Link[]; params: string[] } | undefined {
  const links: Link[] = []
  const params: string[] = []
  let current = value
  for (let split = splitVar(current); split; split = splitVar(current)) {
    const order = RULE.exec(split.name)?.[1]
    const parameter = style[split.name]
    if (order === undefined || typeof parameter !== 'string') break
    if (split.fallback === undefined) return undefined
    const guard = guardToggles(parameter, style, toggles)
    if (!guard) return undefined
    links.unshift({
      order: Number(order),
      native: {
        at: [...new Set(guard.natives.flatMap((native) => native.at))],
        where: [...new Set(guard.natives.flatMap((native) => native.where))],
        within: [
          ...new Map(
            guard.natives
              .flatMap((native) => native.within ?? [])
              .map((branches) => [JSON.stringify(branches), branches]),
          ).values(),
        ],
      },
      field,
      value: guard.rest.trim(),
    })
    params.push(split.name)
    current = split.fallback
  }
  if (!links.length) return undefined
  for (let index = 1; index < links.length; index++)
    if (links[index]!.order <= links[index - 1]!.order) return undefined
  return { base: current, links, params }
}

/** The chain parameters no remaining declaration reads. */
function unread(style: Record<string, unknown>): string[] {
  const params = Object.keys(style).filter(
    (name) => RULE.test(name) || PREDICATE.test(name),
  )
  const reachable = new Set<string>()
  const pending: string[] = []
  const visit = (value: unknown) => {
    if (typeof value !== 'string') return
    for (const match of value.matchAll(/var\(\s*(--[\w-]+)/g))
      if (params.includes(match[1]!) && !reachable.has(match[1]!)) {
        reachable.add(match[1]!)
        pending.push(match[1]!)
      }
  }
  for (const [name, value] of Object.entries(style))
    if (!params.includes(name)) visit(value)
  for (let index = 0; index < pending.length; index++)
    visit(style[pending[index]!])
  return params.filter((name) => !reachable.has(name))
}

/**
 * A part's rules: its base declarations, then one rule per condition in the
 * order the chain read them. A field whose chain reads a toggle CSS cannot
 * select natively keeps its chain in the base rule. When the part knows
 * every class on its element (it carries them all, or there are none), an
 * alpha colour whose parameter nothing on the element sets computes to its
 * colour, so the rule writes the colour (see carry). One whose parameter the
 * part sets to a number no condition changes computes to that mix, so the
 * rule writes the mix once and drops the parameter nothing else reads.
 */
/** A part's rules before they are named: its base declarations, then each
 *  condition's, in the order the chain read them. */
type PartRules = {
  body: string
  conditions: {
    at: readonly string[]
    where: string
    /** The provider's branches the part is or sits under (writeParts). */
    within: readonly string[]
    /** The pseudo element the rule draws, `::before`. */
    after?: string
    body: string
  }[]
}

/**
 * Draws a part's pseudo elements in its own rules. The host set each field
 * as a parameter, `--toned-before-opacity`, that a generic rule on a marker
 * class read: here every rule that set one writes the field on the pseudo
 * element instead, so the element carries neither. A pseudo element's base
 * rule stands before the part's conditions, and each condition's after it.
 * A chain left unlowered stays on the host: the pseudo element inherits the
 * parameters it reads. A field whose chain falls to `initial` writes
 * nothing, as the guaranteed-invalid value stepped aside.
 */
function foldPseudo(rules: PartRules, id?: string): PartRules {
  const prefix = `--${id ? `${id}-` : ''}`
  const split = (body: string) => {
    const host: string[] = []
    const drawn = new Map<string, string[]>()
    for (const [name, value] of declarationList(body)) {
      const channel =
        name.startsWith(`${prefix}toned-`) &&
        pseudoChannel(name.slice(prefix.length))
      if (!channel || channel.keyword) {
        host.push(`${name}:${value}`)
        continue
      }
      if (value === 'initial') continue
      const list = drawn.get(channel.spec.selector) ?? []
      list.push(`${channel.property}:${value}`)
      drawn.set(channel.spec.selector, list)
    }
    return { host: host.join(';'), drawn }
  }
  const base = split(rules.body)
  const conditions: PartRules['conditions'] = [...base.drawn].map(
    ([after, list]) => ({
      at: [],
      where: '',
      within: [],
      after,
      body: list.join(';'),
    }),
  )
  for (const condition of rules.conditions) {
    const { host, drawn } = split(condition.body)
    if (host) conditions.push({ ...condition, body: host })
    for (const [after, list] of drawn)
      conditions.push({ ...condition, after, body: list.join(';') })
  }
  return { body: base.host, conditions }
}

function partRules(
  style: Style,
  toggles: ReadonlyMap<string, Native>,
  carried = '',
  known = false,
): PartRules {
  const base: Record<string, unknown> = { ...style }
  const links: Link[] = []
  for (const [field, value] of Object.entries(style)) {
    // A custom property is a field too: a pseudo element reads its fields
    // through the host's `--<id>-toned-before-*` channels, which inherit.
    if (RULE.test(field) || PREDICATE.test(field) || typeof value !== 'string')
      continue
    const chain = lowerChain(value, field, style, toggles)
    if (!chain) continue
    base[field] = chain.base
    links.push(...chain.links)
  }
  for (const name of unread(base)) delete base[name]
  // A carried atom stood under the inline style, which rolled a field back
  // to it with `revert-layer`; in one rule that keyword would skip it. A
  // field the atom already sets to the same value needs no second write.
  let body = carried
  if (known) {
    const carriedList = declarationList(carried)
    const set = new Set(
      [...Object.keys(style), ...carriedList.map(([name]) => name)].filter(
        (name) => name.startsWith('--'),
      ),
    )
    const linked = new Set(links.map((link) => link.field))
    const constants = new Map<string, number>()
    for (const [name, value] of [...carriedList, ...Object.entries(base)])
      if (
        ALPHA_PARAMETER.test(name) &&
        !linked.has(name) &&
        NUMBER.test(String(value).trim())
      )
        constants.set(name, Number(value))
    const plain = (value: unknown) => {
      const fixed = typeof value === 'string' && FIXED.exec(value.trim())
      if (fixed)
        return +fixed[2]! === 1 ? fixed[1]! : mix(fixed[1]!, +fixed[2]!)
      const match = typeof value === 'string' && SCALED.exec(value.trim())
      if (!match) return value
      const constant = constants.get(match[2]!)
      if (constant !== undefined) return mix(match[1]!, constant)
      return set.has(match[2]!) ? value : match[1]!
    }
    for (const [field, value] of Object.entries(base))
      base[field] = plain(value)
    for (const link of links) link.value = plain(link.value) as string
    // A carried colour's fallbacks stand just before its scaled form.
    const folded: [string, string][] = []
    for (const [property, value] of carriedList) {
      const next = plain(value) as string
      if (next !== value) while (folded.at(-1)?.[0] === property) folded.pop()
      folded.push([property, next])
    }
    const read = (name: string) =>
      [
        ...folded.map(([, value]) => value),
        ...Object.values(base),
        ...links.map((link) => link.value),
      ].some(
        (value) => typeof value === 'string' && value.includes(`var(${name}`),
      )
    const unread = new Set([...constants.keys()].filter((name) => !read(name)))
    for (const name of unread) delete base[name]
    body = folded
      .filter(([name]) => !unread.has(name))
      .map(([name, value]) => `${name}:${value}`)
      .join(';')
  }
  // A field its atom already writes needs no second write, unless a later
  // atom (a shorthand, in the CSS's order) overrides that property: then the
  // field must still stand after it, as the inline style did. A field left at
  // `revert-layer` with no atom of its own is left out: under the inline style
  // it deferred to every rule below, and in one rule the keyword would skip
  // the rest of the part's layer.
  const atoms = declarationList(body)
  for (const [field, value] of Object.entries(base)) {
    const at = atoms.findLastIndex(([name]) => name === cssName(field))
    if (at < 0) {
      if (value === 'revert-layer') delete base[field]
      continue
    }
    const atom = atoms[at]![1]
    const overridden = atoms
      .slice(at + 1)
      .some(
        ([name]) =>
          !name.startsWith('--') && sharesProperty(kebabToCamel(name), field),
      )
    if (overridden) {
      if (value === 'revert-layer') base[field] = atom
    } else if (
      value === 'revert-layer' ||
      String(withCssUnit(field, value as string)).trim() === atom
    )
      delete base[field]
  }
  const out: PartRules = {
    body: [body, declarations(base)].filter(Boolean).join(';'),
    conditions: [],
  }
  links.sort((a, b) => a.order - b.order)
  const key = (native: Native) => JSON.stringify(native)
  for (let index = 0; index < links.length;) {
    const { native } = links[index]!
    const group: Record<string, unknown> = {}
    for (
      ;
      index < links.length && key(links[index]!.native) === key(native);
      index++
    )
      group[links[index]!.field] = links[index]!.value
    // One provider is read through a combinator; a second, held at once,
    // stays the part's own condition: the descendant spelling of every
    // order the two could nest in would multiply the selector.
    const [within = [], ...also] = native.within ?? []
    out.conditions.push({
      at: native.at,
      where: [
        ...native.where,
        ...also.map((branches) =>
          [...branches, ...branches.map((branch) => `${branch} *`)].join(','),
        ),
      ]
        .map((item) => `:where(${item})`)
        .join(''),
      within,
      body: declarations(group) ?? '',
    })
  }
  return out
}

/** Writes the parts' rules, one rule for the parts that share it. Every
 *  element carries one part class, so only a part's own rules ever meet on
 *  an element: a shared rule lists each part's doubled class, which keeps
 *  the specificity the doubled class had, and a part's conditions keep their
 *  order after its base rule. A list, not one `:is()` of the parts: a
 *  browser files a rule under its last compound's class and tries only the
 *  rules filed under an element's classes, while an `:is()` of several is
 *  filed with the rules it tries on every element. A provider is read
 *  through a combinator, `:where(.cx) .p.p` with `:where(.cx).p.p` for the
 *  provider itself: a descendant branch inside the part's own `:where()`
 *  (`.p.p:where(.cx *)`) made Chrome restyle the whole page whenever any
 *  node under a `:has()` provider changed. */
const ALL = '*'

/** The property families a rule sets, on the element or the pseudo-element
 *  it draws: two rules that share none cannot override each other, so their
 *  order does not matter. A shorthand and its longhands are one family, as
 *  are the logical and physical names of one box side or size. */
function reachOf(rule: {
  after?: string
  body: string
}): readonly string[] | 'all' {
  const target = rule.after?.match(/::[\w-]+/)?.[0] ?? ''
  const families = new Set<string>()
  for (const [name] of declarationList(rule.body)) {
    if (name === 'all') return 'all'
    families.add(`${target}${propertyFamily(name)}`)
  }
  return [...families]
}

const FAMILIES: Record<string, string> = {
  column: 'columns',
  inset: 'inset',
  top: 'inset',
  right: 'inset',
  bottom: 'inset',
  left: 'inset',
  font: 'font',
  line: 'font',
  place: 'align',
  align: 'align',
  justify: 'align',
  white: 'text',
  text: 'text',
  width: 'size',
  height: 'size',
  min: 'size',
  max: 'size',
  inline: 'size',
  block: 'size',
}

function propertyFamily(name: string): string {
  if (name.startsWith('--')) return name
  const bare = name.replace(/^-(webkit|moz|ms|o)-/, '')
  if (bare === 'row-gap' || bare === 'column-gap') return 'gap'
  const head = bare.split('-')[0]!
  return FAMILIES[head] ?? head
}

function writeParts(
  names: readonly string[],
  parts: readonly PartRules[],
  shareName: (group: number) => string,
): {
  css: string
  shared: readonly (readonly number[])[]
  bare: readonly number[]
} {
  const selector = (
    members: readonly string[],
    where = '',
    within: readonly string[] = [],
    after = '',
  ) =>
    members
      .flatMap((member) => {
        const self = `${member}${member}${where}`
        return within.length
          ? within.flatMap((branch) => [
              `${self}:where(${branch})${after}`,
              `:where(${branch}) ${self}${after}`,
            ])
          : [`${self}${after}`]
      })
      .join(',')
  const bases = new Map<string, string[]>()
  type Group = {
    at: readonly string[]
    where: string
    within: readonly string[]
    after?: string
    body: string
    members: string[]
  }
  const groups: Group[] = []
  const open = new Map<string, number[]>()
  parts.forEach((part, index) => {
    const name = names[index]!
    const base = bases.get(part.body) ?? []
    base.push(name)
    bases.set(part.body, base)
    // Only rules that can set the same property on the same element need
    // the part's order: each property family keeps the place of the last
    // rule that set it, and a rule goes after every place its own reach.
    const last = new Map<string, number>()
    for (const condition of part.conditions) {
      const key = JSON.stringify([
        condition.at,
        condition.where,
        condition.within,
        condition.after,
        condition.body,
      ])
      const reach = reachOf(condition)
      const after = Math.max(
        -1,
        ...(reach === 'all'
          ? last.values()
          : reach.map((family) => last.get(family) ?? last.get(ALL) ?? -1)),
      )
      let place = open.get(key)?.find((at) => at > after)
      if (place === undefined) {
        place = groups.push({ ...condition, members: [name] }) - 1
        open.set(key, [...(open.get(key) ?? []), place])
      } else groups[place]!.members.push(name)
      if (reach === 'all')
        for (const family of [ALL, ...last.keys()]) last.set(family, place)
      else for (const family of reach) last.set(family, place)
    }
  })
  // A condition two or more parts hold is written once, under a class of its
  // own that each of their elements carries: its selector stays one doubled
  // class however many parts share it, and its place in the list keeps every
  // part's order. A part's own condition keeps the part's class.
  const shared: number[][] = parts.map(() => [])
  const place = new Map(names.map((name, index) => [name, index]))
  const named = new Set(
    parts.flatMap((part, index) => (part.body ? [names[index]!] : [])),
  )
  let count = 0
  const rules = groups.map(({ at, where, within, after, body, members }) => {
    let selected = members
    if (members.length === 1) named.add(members[0]!)
    else {
      const group = count++
      for (const member of members) shared[place.get(member)!]!.push(group)
      selected = [shareName(group)]
    }
    return at.reduceRight(
      (rule, wrap) => `${wrap}{${rule}}`,
      `${selector(selected, where, within, after)}{${body}}`,
    )
  })
  return {
    css: [
      ...[...bases]
        .filter(([body]) => body)
        .map(([body, members]) => `${selector(members)}{${body}}`),
      ...rules,
    ].join('\n'),
    shared,
    // A part whose every rule is shared: no rule names its own class.
    bare: names.flatMap((name, index) => (named.has(name) ? [] : [index])),
  }
}

function* variantAxes(
  predicate: Predicate,
): Generator<[string, readonly string[]]> {
  if (predicate.op === 'not') yield* variantAxes(predicate.operand)
  else if (predicate.op === 'atom') {
    if (predicate.fact.kind === 'variant')
      yield [predicate.fact.axis, predicate.fact.values]
  } else for (const operand of predicate.operands) yield* variantAxes(operand)
}

/**
 * The variant combinations a plan's parts read, or only its defaults when
 * one part's combinations outnumber the cap (the rest stay inline), and
 * whether the cap cut them. A part's style reads only the axes its own
 * declarations name, so each part counts only those: axes that restyle
 * different parts add their values rather than multiply them. Every other
 * axis stays at its default, which leaves that part's style unchanged.
 */
function combinations(plan: CompiledPlan): {
  combos: Record<string, string>[]
  capped: boolean
} {
  const byPart = new Map<string, Map<string, Set<string>>>()
  for (const operation of [...plan.operations, ...plan.extensions]) {
    const part = hostPart(operation.origin.part)
    const axes = byPart.get(part) ?? new Map<string, Set<string>>()
    byPart.set(part, axes)
    for (const [axis, values] of variantAxes(operation.predicate)) {
      const known = axes.get(axis) ?? new Set()
      for (const value of values) known.add(value)
      axes.set(axis, known)
    }
  }
  const seen = new Set<string>()
  const out: Record<string, string>[] = []
  for (const axes of byPart.values()) {
    let combos: Record<string, string>[] = [{}]
    for (const [axis, values] of axes) {
      if (combos.length * (values.size + 1) > MAX_COMBINATIONS)
        return { combos: [{}], capped: true }
      combos = combos.flatMap((combo) => [
        combo,
        ...[...values].map((value) => ({ ...combo, [axis]: value })),
      ])
    }
    for (const combo of combos) {
      const key = plainKey(combo)!
      if (seen.has(key)) continue
      seen.add(key)
      out.push(combo)
    }
  }
  return { combos: out.length ? out : [{}], capped: false }
}

/**
 * The part styles a set of sheets renders with these tokens, by hash, and
 * the CSS rule for each. A part whose element carries only markers and
 * atoms (see foldableAtoms) carries the atoms too: its rule starts with
 * their declarations in the order the CSS wrote them, and the element keeps
 * only its markers and the part class.
 */
export function compileParts(
  system: TokenSystem<AnyDeclaration>,
  sheets: readonly { sheet: object; plan: CompiledPlan }[],
  tokens: Tokens,
  scope?: string,
  atoms: ReadonlyMap<string, Atom> = new Map(),
): {
  hashes: readonly string[]
  css: string
  /** For each part, the shared condition classes it carries. */
  shared: readonly (readonly number[])[]
  /** The parts whose every rule is shared, which carry no class of their own. */
  bare: readonly number[]
  /** The classes compiled parts carry. */
  carried: ReadonlySet<string>
  /** The classes a rendering leaves on its element. */
  loose: ReadonlySet<string>
  /** The plans whose variant combinations the cap cut. */
  capped: readonly CompiledPlan[]
} {
  const carriedClasses = new Set<string>()
  const loose = new Set<string>()
  const capped: CompiledPlan[] = []
  const rules = new Map<
    string,
    { key: string; style: Style; body: string; known: boolean }
  >()
  const prefix = partPrefix(system)
  // A scoped system's toggles hold only under its scope: its chains stay.
  const toggles = scope
    ? new Map<string, Native>()
    : nativeToggles(
        system.system as Parameters<typeof nativeToggles>[0],
        system.id,
      )
  for (const { sheet, plan } of sheets) {
    const defaults = (sheet as Record<symbol, object>)[SYMBOL_DEFAULTS]
    const { combos, capped: cut } = combinations(plan)
    if (cut) capped.push(plan)
    for (const combo of combos) {
      const resolved = resolveCssPlan(plan, system, tokens, {
        ...defaults,
        ...combo,
      })
      for (const { className = '', style } of Object.values(resolved)) {
        let hash = partHash(style)
        if (!hash) {
          for (const name of className.split(/\s+/)) if (name) loose.add(name)
          continue
        }
        let key = plainKey(style)!
        const classes = partAtoms(className, system.id)
        let body = ''
        let known = false
        // A scoped system's atoms hold only under its scope: they stay.
        if (scope ? classes.length : !classes.every((name) => atoms.has(name)))
          for (const name of classes) loose.add(name)
        else {
          // The part knows every class on its element: it carries them.
          for (const name of classes) carriedClasses.add(name)
          hash = partHash(style, classes.join(' '))!
          key = `${classes.join(' ')}\0${key}`
          body = carry(
            classes.map((name) => atoms.get(name)!),
            style,
          )
          known = true
        }
        const seen = rules.get(hash)
        if (seen) {
          if (seen.key !== key)
            throw new Error(
              `Toned build: two part styles share the hash ${hash}`,
            )
          continue
        }
        rules.set(hash, { key, style, body, known })
      }
    }
  }
  // A part's class is its place in this list, so the order is free: the
  // order the sheets render them in keeps like rules together, which
  // compresses far better than a hash order.
  const hashes = [...rules.keys()]
  const shares = sharePrefix(system)
  const { css, shared, bare } = writeParts(
    hashes.map((_, index) => `.${partClass(prefix, index)}`),
    hashes.map((hash) => {
      const { style, body, known } = rules.get(hash)!
      return foldPseudo(partRules(style, toggles, body, known), system.id)
    }),
    (group) => `.${partClass(shares, group)}`,
  )
  return {
    hashes,
    css,
    shared,
    bare,
    carried: carriedClasses,
    loose,
    capped,
  }
}
