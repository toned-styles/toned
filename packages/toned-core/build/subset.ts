import type { CompiledPlan, Predicate } from '../core/plan.ts'
import { pseudoValueFields, splitPseudoPart } from '../core/pseudo-elements.ts'
import type { TokenStyleDeclaration } from '../types/index.ts'
import { DEFAULT_ALPHA_STEPS, splitAlphaValue } from '../utils/alpha.ts'
import { isCssWideKeyword } from '../utils/css-value.ts'
import { valueClassName } from '../utils/value-class.ts'

/**
 * What a set of sheets draws from a system's generated CSS: the token values
 * written as atomic classes (`gap_4`) and the pseudo element fields their
 * blocks set (`after:content`), and the pseudo and declared states whose
 * toggles their condition chains read (`hover`, `open`, `src-open`), and the
 * colour values they wash with an alpha (`bgColor_ink` for `'ink/50'`), and the
 * named media conditions they read (`wide`). A subset
 * build writes only these, and plain colour rules for every other colour
 * value; the full build writes everything the declaration can produce.
 */
export interface BuildSubset {
  readonly atoms: readonly string[]
  readonly pseudoElements: readonly string[]
  readonly states: readonly string[]
  readonly alphas: readonly string[]
  readonly media: readonly string[]
  /** The hashes of the part styles the build wrote as classes
   *  (build/parts.ts), each at the number its class carries; a renderer
   *  emits the class instead of the style. */
  readonly parts?: readonly string[]
  /** For each part, by its number, the shared condition classes it carries
   *  (build/parts.ts): a condition two or more parts hold is one rule under
   *  one class, which the renderer adds to each of those parts' elements. */
  readonly shared?: readonly (readonly number[])[]
  /** The parts whose every rule is shared: no rule names a class of their
   *  own, so their elements carry only the shared classes. */
  readonly bare?: readonly number[]
  /** The atoms no element renders alone: a compiled part carries their
   *  declarations, or writes them in a condition's native rule, so the CSS
   *  writes no rule for them; a renderer refuses anything else that needs
   *  one. */
  readonly carried?: readonly string[]
  /** States only compiled parts use, each writing its condition natively:
   * no rule reads their toggles, so the build writes none. */
  readonly carriedStates?: readonly string[]
  /** Pseudo element fields only compiled parts set (`before:opacity`): their
   * own rules draw them, so the build writes no generic rule and the element
   * carries no channel. */
  readonly carriedPseudo?: readonly string[]
  /** The animations pseudo element blocks play (`animation_spin` for
   *  `'::after': { animation: 'spin' }`): the host's bridge writes the name
   *  as a variable, so no atom names it, yet its keyframes must be written. */
  readonly pseudoAnimations?: readonly string[]
  /** The animations the build was told to keep by name
   *  (`buildStyles({ subset: { animations } })`): no listed sheet plays them,
   *  yet their keyframes are written, for plain CSS outside the sheets. */
  readonly animations?: readonly string[]
}

/** One use the plan makes of generated CSS, with the part that makes it. */
interface Use {
  readonly kind:
    | 'atom'
    | 'pseudo'
    | 'pseudoAnimation'
    | 'state'
    | 'alpha'
    | 'media'
  readonly key: string
  readonly part: string
  readonly label: string
}

/** The state and media toggle names a predicate reads (`hover:open` reads
 * both states). A fixed-width media fact (`>=600`) has no named toggle. */
function* toggleNames(
  predicate: Predicate,
): Generator<{ kind: 'state' | 'media'; name: string }> {
  if (predicate.op === 'not') yield* toggleNames(predicate.operand)
  else if (predicate.op === 'atom') {
    const fact = predicate.fact
    if (fact.kind === 'state')
      for (const name of fact.name.split(':')) yield { kind: 'state', name }
    else if (fact.kind === 'media' && fact.min === undefined)
      yield { kind: 'media', name: fact.name }
  } else for (const operand of predicate.operands) yield* toggleNames(operand)
}

function* planUses(
  declaration: TokenStyleDeclaration,
  plan: CompiledPlan,
  canonicalFields: boolean,
): Generator<Use> {
  for (const operation of [...plan.operations, ...plan.extensions]) {
    const part = operation.origin.part
    const toggles = [...toggleNames(operation.predicate)]
    // The legacy source grammar reads the nearest source's channel instead.
    const channel = operation.origin.legacyChannel
    if (channel)
      toggles.push({
        kind: 'state',
        name: `${channel.scope === 'sibling' ? 'sib' : 'src'}-${channel.state}`,
      })
    for (const { kind, name } of toggles)
      yield { kind, key: name, part, label: `${kind} '${name}'` }
  }
  for (const operation of plan.operations) {
    const config = (declaration as Record<string, unknown>)[operation.token] as
      | {
          values?: readonly unknown[]
          animationRole?: string
          alphaChannel?: unknown
          alphaSteps?: readonly number[]
        }
      | undefined
    if (!config?.values) continue
    const pseudo = splitPseudoPart(operation.origin.part)
    if (pseudo) {
      // A keyword has its own rule, keyed by it (dom/generate.ts).
      const keyword = isCssWideKeyword(operation.value)
        ? `:${String(operation.value).trim().toLowerCase()}`
        : ''
      for (const field of pseudoValueFields(
        declaration,
        operation.token,
        operation.value,
        canonicalFields,
      ))
        yield {
          kind: 'pseudo',
          key: `${pseudo.pseudo}:${field}${keyword}`,
          part: pseudo.host,
          label: `'::${pseudo.pseudo}' ${field}`,
        }
      if (
        config.animationRole === 'animation' &&
        config.values.includes(operation.value)
      )
        yield {
          kind: 'pseudoAnimation',
          key: `${operation.token}_${valueClassName(operation.value)}`,
          part: pseudo.host,
          label: `'::${pseudo.pseudo}' ${operation.token} '${String(operation.value)}'`,
        }
      continue
    }
    const alpha = config.alphaChannel ? splitAlphaValue(operation.value) : null
    if (alpha) {
      const part = operation.origin.part
      yield {
        kind: 'alpha',
        key: `${operation.token}_${valueClassName(alpha.base)}`,
        part,
        label: `an alpha on ${operation.token} '${String(alpha.base)}'`,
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
    pseudoAnimation: new Set<string>(),
    state: new Set<string>(),
    alpha: new Set<string>(),
    media: new Set<string>(),
  }
  for (const plan of plans)
    for (const use of planUses(declaration, plan, canonicalFields))
      sets[use.kind].add(use.key)
  return Object.freeze({
    atoms: Object.freeze([...sets.atom].sort()),
    pseudoElements: Object.freeze([...sets.pseudo].sort()),
    states: Object.freeze([...sets.state].sort()),
    alphas: Object.freeze([...sets.alpha].sort()),
    media: Object.freeze([...sets.media].sort()),
    ...(sets.pseudoAnimation.size
      ? { pseudoAnimations: Object.freeze([...sets.pseudoAnimation].sort()) }
      : {}),
  })
}

/** A subset as sets, keyed like a {@link Use}'s kind. */
export interface SubsetSets {
  readonly atoms: ReadonlySet<string>
  readonly pseudoElements: ReadonlySet<string>
  readonly states: ReadonlySet<string>
  readonly alphas: ReadonlySet<string>
  readonly media: ReadonlySet<string>
  readonly carried: ReadonlySet<string>
  readonly carriedStates: ReadonlySet<string>
  readonly carriedPseudo: ReadonlySet<string>
  readonly pseudoAnimations: ReadonlySet<string>
  readonly animations: ReadonlySet<string>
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
      media: new Set(subset.media),
      carried: new Set(subset.carried),
      carriedStates: new Set(subset.carriedStates),
      carriedPseudo: new Set(subset.carriedPseudo),
      pseudoAnimations: new Set(subset.pseudoAnimations),
      animations: new Set(subset.animations),
    }
    known.set(subset, sets)
  }
  return sets
}

/**
 * Refuse a plan that draws CSS a subset build left out: rendered, its class
 * would match no rule and the part would silently lose the style. A sheet
 * the build compiled may use an atom only its compiled parts carry; an
 * inline token object may not.
 */
export function assertPlanInSubset(
  systemId: string,
  subset: BuildSubset,
  declaration: TokenStyleDeclaration,
  plan: CompiledPlan,
  canonicalFields: boolean,
  compiledSheet = false,
): void {
  const sets = subsetSets(subset)
  const of = {
    atom: sets.atoms,
    pseudo: sets.pseudoElements,
    pseudoAnimation: sets.pseudoAnimations,
    state: sets.states,
    alpha: sets.alphas,
    media: sets.media,
  }
  for (const use of planUses(declaration, plan, canonicalFields)) {
    if (of[use.kind].has(use.key)) continue
    if (
      compiledSheet &&
      (use.kind === 'atom'
        ? sets.carried
        : use.kind === 'state'
          ? sets.carriedStates
          : use.kind === 'pseudo'
            ? sets.carriedPseudo
            : undefined
      )?.has(use.key)
    )
      continue
    throw new Error(
      `Toned manifest ${systemId}: ${use.part} sets ${use.label}, which the subset build left out; add its sheet to buildStyles({ subset })`,
    )
  }
}
