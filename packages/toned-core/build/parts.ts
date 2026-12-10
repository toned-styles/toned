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
  type Contexts,
  stateSuffix,
  withinVariable,
} from '../system/contexts.ts'
import {
  isElementSelector,
  needsHover,
  type StateDeclaration,
  stateSelector,
} from '../system/states.ts'
import type { TokenSystem, Tokens } from '../types/index.ts'
import type { AnyDeclaration } from '../types/system.ts'
import { camelToKebab, withCssUnit } from '../utils/css.ts'
import { conditionRule, isMediaCondition } from '../utils/media-query.ts'
import { plainKey } from '../utils/plain-key.ts'
import { SYMBOL_DEFAULTS } from '../utils/symbols.ts'

type Style = Readonly<Record<string, unknown>>

/** Variant combinations resolved per sheet before only its defaults are. */
const MAX_COMBINATIONS = 64

/** The class prefix of a compiled part in this system's namespace. */
export const partPrefix = (system: { id?: string }) =>
  `${system.id ? `${system.id}--` : 'toned-'}p_`

function fnv(text: string, seed: number): string {
  let hash = seed
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(36).padStart(7, '0')
}

/** The declarations React writes for a style object, in its order. */
function declarations(style: Style): string | undefined {
  let css = ''
  for (const [field, raw] of Object.entries(style)) {
    if (raw == null || typeof raw === 'boolean' || raw === '') continue
    if (typeof raw !== 'string' && typeof raw !== 'number') return undefined
    const value = String(withCssUnit(field, raw)).trim()
    if (/[{}]/.test(value)) return undefined
    const name = field.startsWith('--')
      ? field
      : /^(Webkit|Moz|ms)[A-Z]/.test(field)
        ? `-${camelToKebab(field)}`
        : camelToKebab(field)
    css += `${css ? ';' : ''}${name}:${value}`
  }
  return css || undefined
}

/** A part style's hash, or undefined when it cannot be compiled. */
export function partHash(style: Style): string | undefined {
  if (!declarations(style)) return undefined
  const key = plainKey(style)
  return key === undefined
    ? undefined
    : `${fnv(key, 2166136261)}${fnv(key, 3735928559)}`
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
    const under = (selector: string) => [`${selector},${selector} *`]
    toggles.set(variable(withinVariable({ name })), {
      at: [],
      where: under(provider),
    })
    if (declaration.providers !== 'any') continue
    for (const value of declaration.values ?? [])
      toggles.set(variable(withinVariable({ name, value })), {
        at: [],
        where: under(`.${marker(`_cx_${name}_${value}`)}`),
      })
    for (const state of declaration.states ?? []) {
      const selector = stateSuffix(state, config.states)
      toggles.set(variable(withinVariable({ name, state })), {
        at: needsHover(selector) ? [HOVER] : [],
        where: under(`${provider}${selector}`),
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
 * select natively keeps its chain in the base rule.
 */
function partRules(
  style: Style,
  selector: string,
  toggles: ReadonlyMap<string, Native>,
): string {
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
  let css = `${selector}{${declarations(base)}}`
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
    const where = native.where.map((item) => `:where(${item})`).join('')
    css += native.at.reduceRight(
      (rule, at) => `${at}{${rule}}`,
      `${selector}${where}{${declarations(group)}}`,
    )
  }
  return css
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

/** Every variant combination a plan reads, or only its defaults when the
 *  combinations outnumber the cap (the rest stay inline). */
function combinations(plan: CompiledPlan): Record<string, string>[] {
  const axes = new Map<string, Set<string>>()
  for (const operation of [...plan.operations, ...plan.extensions])
    for (const [axis, values] of variantAxes(operation.predicate)) {
      const known = axes.get(axis) ?? new Set()
      for (const value of values) known.add(value)
      axes.set(axis, known)
    }
  let out: Record<string, string>[] = [{}]
  for (const [axis, values] of axes) {
    if (out.length * (values.size + 1) > MAX_COMBINATIONS) return [{}]
    out = out.flatMap((combo) => [
      combo,
      ...[...values].map((value) => ({ ...combo, [axis]: value })),
    ])
  }
  return out
}

/**
 * The part styles a set of sheets renders with these tokens, by hash, and
 * the CSS rule for each.
 */
export function compileParts(
  system: TokenSystem<AnyDeclaration>,
  sheets: readonly { sheet: object; plan: CompiledPlan }[],
  tokens: Tokens,
  scope?: string,
): { hashes: readonly string[]; css: string } {
  const rules = new Map<string, { key: string; css: string }>()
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
    for (const combo of combinations(plan)) {
      const resolved = resolveCssPlan(plan, system, tokens, {
        ...defaults,
        ...combo,
      })
      for (const { style } of Object.values(resolved)) {
        const hash = partHash(style)
        if (!hash) continue
        const key = plainKey(style)!
        const known = rules.get(hash)
        if (known) {
          if (known.key !== key)
            throw new Error(
              `Toned build: two part styles share the hash ${hash}`,
            )
          continue
        }
        const name = `.${prefix}${hash}`
        rules.set(hash, {
          key,
          css: partRules(style, `${name}${name}`, toggles),
        })
      }
    }
  }
  const hashes = [...rules.keys()].sort()
  return {
    hashes,
    css: hashes.map((hash) => rules.get(hash)!.css).join('\n'),
  }
}
