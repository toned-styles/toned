/**
 * Compiled part classes. A part's conditional fields (a width, a context, a
 * state, motion) render as an inline custom-property chain, which every
 * element carrying the part repeats in its `style` attribute. A subset build
 * knows every sheet the page renders, so it resolves each part once, writes
 * the style the renderer would have put inline as one class rule, and lists
 * the rule's hash in the manifest. A renderer bound to that manifest then
 * emits the class instead of the inline style.
 *
 * The class holds exactly the declarations the inline style held, so the
 * output is the same by construction; the renderer looks the style up by its
 * content, so a style the build never rendered (other tokens, other facts)
 * stays inline. The rule comes after the atomic classes, and its doubled
 * selector outranks them and any compound atomic rule, as the inline style
 * did.
 */
import { resolveCssPlan } from '../backends/css/plan.ts'
import type { CompiledPlan, Predicate } from '../core/plan.ts'
import type { TokenSystem, Tokens } from '../types/index.ts'
import type { AnyDeclaration } from '../types/system.ts'
import { camelToKebab, withCssUnit } from '../utils/css.ts'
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
): { hashes: readonly string[]; css: string } {
  const rules = new Map<string, { key: string; css: string }>()
  const prefix = partPrefix(system)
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
          css: `${name}${name}{${declarations(style)}}`,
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
