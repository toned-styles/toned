import type { CompiledPlan, Predicate } from '../core/plan.ts'
import { pseudoValueFields, splitPseudoPart } from '../core/pseudo-elements.ts'
import type { TokenStyleDeclaration } from '../types/index.ts'
import { DEFAULT_ALPHA_STEPS, splitAlphaValue } from '../utils/alpha.ts'
import { valueClassName } from '../utils/value-class.ts'

/**
 * What a set of sheets draws from a system's generated CSS: the token values
 * written as atomic classes (`gap_4`) and the pseudo element fields their
 * blocks set (`after:content`), and the pseudo and declared states whose
 * toggles their condition chains read (`hover`, `open`, `src-open`), and the
 * colour tokens they wash with an alpha (`bgColor` for `'ink/50'`). A subset
 * build writes only these, and plain colour rules for every other colour
 * token; the full build writes everything the declaration can produce.
 */
export interface BuildSubset {
  readonly atoms: readonly string[]
  readonly pseudoElements: readonly string[]
  readonly states: readonly string[]
  readonly alphas: readonly string[]
}

/** One use the plan makes of generated CSS, with the part that makes it. */
interface Use {
  readonly kind: 'atom' | 'pseudo' | 'state' | 'alpha'
  readonly key: string
  readonly part: string
  readonly label: string
}

/** The state names a predicate's toggles are read by (`hover:open` reads both). */
function* stateNames(predicate: Predicate): Generator<string> {
  if (predicate.op === 'not') yield* stateNames(predicate.operand)
  else if (predicate.op === 'atom') {
    if (predicate.fact.kind === 'state') yield* predicate.fact.name.split(':')
  } else for (const operand of predicate.operands) yield* stateNames(operand)
}

function* planUses(
  declaration: TokenStyleDeclaration,
  plan: CompiledPlan,
  canonicalFields: boolean,
): Generator<Use> {
  for (const operation of [...plan.operations, ...plan.extensions]) {
    const part = operation.origin.part
    const names = [...stateNames(operation.predicate)]
    // The legacy source grammar reads the nearest source's channel instead.
    const channel = operation.origin.legacyChannel
    if (channel)
      names.push(
        `${channel.scope === 'sibling' ? 'sib' : 'src'}-${channel.state}`,
      )
    for (const name of names)
      yield { kind: 'state', key: name, part, label: `state '${name}'` }
  }
  for (const operation of plan.operations) {
    const config = (declaration as Record<string, unknown>)[operation.token] as
      | {
          values?: readonly unknown[]
          alphaChannel?: unknown
          alphaSteps?: readonly number[]
        }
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
    const alpha = config.alphaChannel ? splitAlphaValue(operation.value) : null
    if (alpha) {
      const part = operation.origin.part
      yield {
        kind: 'alpha',
        key: operation.token,
        part,
        label: `an alpha on '${operation.token}'`,
      }
      // A listed step is a class; any other alpha is an inline parameter.
      if ((config.alphaSteps ?? DEFAULT_ALPHA_STEPS).includes(alpha.alpha)) {
        const key = `${operation.token}$${alpha.alpha}`
        yield { kind: 'atom', key, part, label: key }
      }
    }
    const value = alpha?.base ?? operation.value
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
  const sets = {
    atom: new Set<string>(),
    pseudo: new Set<string>(),
    state: new Set<string>(),
    alpha: new Set<string>(),
  }
  for (const plan of plans)
    for (const use of planUses(declaration, plan, canonicalFields))
      sets[use.kind].add(use.key)
  return Object.freeze({
    atoms: Object.freeze([...sets.atom].sort()),
    pseudoElements: Object.freeze([...sets.pseudo].sort()),
    states: Object.freeze([...sets.state].sort()),
    alphas: Object.freeze([...sets.alpha].sort()),
  })
}

/** A subset as sets, keyed like a {@link Use}'s kind. */
export interface SubsetSets {
  readonly atoms: ReadonlySet<string>
  readonly pseudoElements: ReadonlySet<string>
  readonly states: ReadonlySet<string>
  readonly alphas: ReadonlySet<string>
}

const known = new WeakMap<BuildSubset, SubsetSets>()

/** The subset as sets, built once per manifest subset. */
export function subsetSets(subset: BuildSubset): SubsetSets {
  let sets = known.get(subset)
  if (!sets) {
    sets = {
      atoms: new Set(subset.atoms),
      pseudoElements: new Set(subset.pseudoElements),
      states: new Set(subset.states),
      alphas: new Set(subset.alphas),
    }
    known.set(subset, sets)
  }
  return sets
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
  const sets = subsetSets(subset)
  const of = {
    atom: sets.atoms,
    pseudo: sets.pseudoElements,
    state: sets.states,
    alpha: sets.alphas,
  }
  for (const use of planUses(declaration, plan, canonicalFields)) {
    if (of[use.kind].has(use.key)) continue
    throw new Error(
      `Toned manifest ${systemId}: ${use.part} sets ${use.label}, which the subset build left out; add its sheet to buildStyles({ subset })`,
    )
  }
}
