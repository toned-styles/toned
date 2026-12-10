import type { CompiledPlan } from '../core/plan.ts'
import { pseudoValueFields, splitPseudoPart } from '../core/pseudo-elements.ts'
import type { TokenStyleDeclaration } from '../types/index.ts'
import { splitAlphaValue } from '../utils/alpha.ts'
import { valueClassName } from '../utils/value-class.ts'

/**
 * What a set of sheets draws from a system's generated CSS: the token values
 * written as atomic classes (`gap_4`) and the pseudo element fields their
 * blocks set (`after:content`). A subset build writes only these; the full
 * build writes every value and field the declaration can produce.
 */
export interface BuildSubset {
  readonly atoms: readonly string[]
  readonly pseudoElements: readonly string[]
}

/** One use the plan makes of generated CSS, with the part that makes it. */
interface Use {
  readonly kind: 'atom' | 'pseudo'
  readonly key: string
  readonly part: string
  readonly label: string
}

function* planUses(
  declaration: TokenStyleDeclaration,
  plan: CompiledPlan,
  canonicalFields: boolean,
): Generator<Use> {
  for (const operation of plan.operations) {
    const config = (declaration as Record<string, unknown>)[operation.token] as
      | { values?: readonly unknown[]; alphaChannel?: unknown }
      | undefined
    if (!config?.values) continue
    const pseudo = splitPseudoPart(operation.origin.part)
    if (pseudo) {
      for (const field of pseudoValueFields(
        declaration,
        operation.token,
        operation.value,
        canonicalFields,
      ))
        yield {
          kind: 'pseudo',
          key: `${pseudo.pseudo}:${field}`,
          part: pseudo.host,
          label: `'::${pseudo.pseudo}' ${field}`,
        }
      continue
    }
    const value = config.alphaChannel
      ? (splitAlphaValue(operation.value)?.base ?? operation.value)
      : operation.value
    if (value instanceof Number || value instanceof String) continue
    if (!config.values.includes(value)) continue
    const key = `${operation.token}_${valueClassName(value)}`
    yield { kind: 'atom', key, part: operation.origin.part, label: key }
  }
}

/** The subset a set of compiled plans draws from the system's CSS. */
export function collectSubset(
  declaration: TokenStyleDeclaration,
  plans: Iterable<CompiledPlan>,
  canonicalFields: boolean,
): BuildSubset {
  const atoms = new Set<string>()
  const pseudoElements = new Set<string>()
  for (const plan of plans)
    for (const use of planUses(declaration, plan, canonicalFields))
      (use.kind === 'atom' ? atoms : pseudoElements).add(use.key)
  return Object.freeze({
    atoms: Object.freeze([...atoms].sort()),
    pseudoElements: Object.freeze([...pseudoElements].sort()),
  })
}

const sets = new WeakMap<
  BuildSubset,
  { atoms: ReadonlySet<string>; pseudoElements: ReadonlySet<string> }
>()

/** The subset as sets, built once per manifest subset. */
export function subsetSets(subset: BuildSubset): {
  atoms: ReadonlySet<string>
  pseudoElements: ReadonlySet<string>
} {
  let known = sets.get(subset)
  if (!known) {
    known = {
      atoms: new Set(subset.atoms),
      pseudoElements: new Set(subset.pseudoElements),
    }
    sets.set(subset, known)
  }
  return known
}

/**
 * Refuse a plan that draws CSS a subset build left out: rendered, its class
 * would match no rule and the part would silently lose the style.
 */
export function assertPlanInSubset(
  systemId: string,
  subset: BuildSubset,
  declaration: TokenStyleDeclaration,
  plan: CompiledPlan,
  canonicalFields: boolean,
): void {
  const { atoms, pseudoElements } = subsetSets(subset)
  for (const use of planUses(declaration, plan, canonicalFields)) {
    if ((use.kind === 'atom' ? atoms : pseudoElements).has(use.key)) continue
    throw new Error(
      `Toned manifest ${systemId}: ${use.part} sets ${use.label}, which the subset build left out; add its sheet to buildStyles({ subset })`,
    )
  }
}
