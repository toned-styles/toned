import { validateGridDeclarations } from '../grid/validation.ts'
import { sharedRuntimeNormalization } from '../stylesheet/matcher/sharedNormalization.ts'
import { getStylesheetPlan } from '../stylesheet/plans.ts'
import {
  type RuleObject,
  TOKEN_OPERATIONS,
  type TokenOperation,
} from '../stylesheet/rule-protocol.ts'
import { ownerOf } from '../system/owner.ts'
import {
  type StateDeclaration,
  type StateRelation,
  stateRelations,
  undeclaredRelationMessage,
} from '../system/states.ts'
import type {
  TokenStyleDeclaration,
  TokenSystem,
  Tokens,
} from '../types/index.ts'
import type { AnyDeclaration } from '../types/system.ts'
import {
  certifyImmutableReference,
  freezeOwned,
  immutableSnapshot,
} from '../utils/immutable.ts'
import { resolvePlatformKeys } from '../utils/platform.ts'
import {
  conditionPredicate,
  evaluatePredicate,
  FALSE,
  type Fact,
  type Facts,
  type Predicate,
  queryPredicate,
  specializePlatform,
  TRUE,
} from './predicates.ts'
import { hostPart, splitPseudoPart } from './pseudo-elements.ts'
import { resolveToken } from './resolve.ts'
import { logicalFields } from './values.ts'

export type { Fact, Facts, Predicate } from './predicates.ts'
export { evaluatePredicate, factKey } from './predicates.ts'

// The shared constants are frozen leaves; certify them so a resolve carries
// them by identity rather than snapshotting a copy for every operation.
for (const constant of [TRUE, FALSE] as const) {
  certifyImmutableReference((constant as { operands: object }).operands)
  certifyImmutableReference(constant)
}

export interface DeclarationOrigin {
  readonly id: string
  readonly part: string
  readonly path: readonly string[]
  readonly token: string
  readonly layer: number
  readonly order: number
  /** Authored Boolean query boundary, independent of user part/token names. */
  readonly query?: true
  /** Legacy CSS source scope; portable backends retain the ordinary state fact. */
  readonly legacyChannel?: {
    readonly source: string
    readonly state: string
    readonly scope: 'ancestor' | 'sibling'
  }
  readonly source?: {
    readonly file: string
    readonly line: number
    readonly column: number
  }
}
export interface ResolvedOperation {
  /** Original token input, for finite output mappings; never a resolved field. */
  readonly tokenValue?: unknown
  readonly field: string
  readonly value: unknown
  readonly predicate: Predicate
  readonly origin: DeclarationOrigin
}
export interface DeclarationOperation {
  readonly token: string
  readonly value: unknown
  readonly predicate: Predicate
  readonly origin: DeclarationOrigin
}
export interface CompiledPlan {
  readonly id: string
  readonly platform: 'web' | 'native'
  readonly parts: readonly string[]
  readonly kinds: Readonly<Record<string, string>>
  readonly requiredExtensions: readonly string[]
  /** Opaque capability-owned payloads, kept outside portable field operations. */
  readonly extensions: readonly DeclarationOperation[]
  readonly operations: readonly DeclarationOperation[]
  readonly diagnostics: readonly ShadowDiagnostic[]
  /**
   * Parts named as the source of a root channel key (`'Input~:checked'`,
   * `'Root:hover'`), whether or not the key styles anything in this sheet:
   * an empty key (`'Input~:checked': {}`) marks a source for targets in
   * another sheet, which read `':sib-checked'` themselves.
   */
  readonly channelSources: readonly string[]
}
export interface ShadowDiagnostic {
  /**
   * `shadowed-field`: a later declaration whose conditions the earlier one's
   * imply replaces it everywhere. `variant-shadows-condition`: a variant sets
   * a field unconditionally after the part set it under a width (`'@md'`, a
   * container step), so the variant's value wins at that width too.
   */
  readonly code: 'shadowed-field' | 'variant-shadows-condition'
  readonly field: string
  readonly earlier: DeclarationOrigin
  readonly later: DeclarationOrigin
}

// Stable IDs are content-addressed, never request/mount counters. Hash collisions
// cannot alias plans: caches are keyed by declaration identity, not this label.
function digest(value: string): string {
  let a = 2166136261
  let b = 2246822507
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 16777619)
    b = Math.imul(b ^ value.charCodeAt(i), 3266489909)
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`
}

const partIndexes = new WeakMap<
  CompiledPlan,
  Readonly<Record<string, readonly DeclarationOperation[]>>
>()

function operationsByPart(plan: CompiledPlan) {
  let parts = partIndexes.get(plan)
  if (!parts) {
    const index: Record<string, DeclarationOperation[]> = Object.fromEntries(
      plan.parts.map((part) => [part, []]),
    )
    for (const operation of plan.operations)
      index[operation.origin.part]!.push(operation)
    parts = Object.freeze(
      Object.fromEntries(
        Object.entries(index).map(([part, entries]) => [
          part,
          Object.freeze(entries),
        ]),
      ),
    )
    partIndexes.set(plan, parts)
  }
  return parts
}

const cache = new WeakMap<object, WeakMap<object, Map<string, CompiledPlan>>>()

export function compilePlan(
  system: TokenSystem<AnyDeclaration>,
  sheet: object,
  platform: 'web' | 'native',
): CompiledPlan {
  const declaration = getStylesheetPlan(sheet)
  if (declaration.ref !== ownerOf(system))
    throw new Error('Toned: stylesheet belongs to a different system')
  return compileRules(system, declaration.rules, platform)
}

/**
 * A part's own channel key (`':sib-disabled'`, `':src-open'`, the lowered
 * spelling of `'Control~:disabled'` / `'Control:open'`) reads a declared state
 * through a relation; the system emits that channel's CSS only when the state
 * declares the relation, so an undeclared one throws, naming it. Keys the
 * cross-element rewrite lowered were checked there already.
 */
function checkChannelKey(
  key: string,
  states: Readonly<Record<string, StateDeclaration>>,
): void {
  // Conditions are keyed `<part>:<state>`; a channel key is `<part>:sib-<state>`.
  const channel = /^[^:]*:((sib|src)-(.+))$/.exec(key)
  if (!channel) return
  const [, written, prefix, state] = channel as unknown as [
    string,
    string,
    string,
    string,
  ]
  if (!Object.hasOwn(states, state) || Object.hasOwn(states, written)) return
  const relation: StateRelation = prefix === 'sib' ? 'sibling' : 'ancestor'
  if (!stateRelations(states[state]).includes(relation))
    throw new Error(
      undeclaredRelationMessage(`:${written}`, state, relation, states[state]!),
    )
}
/**
 * The sources of a sheet's root channel keys (`'<part>:<state>'`,
 * `'<part>~:<state>'`) that ride a CSS channel: `:hover`, an ancestor
 * `:focus-within`, or a declared state offering the relation. A declared state
 * read through a relation it does not declare throws, even when the key is
 * empty, as it does when the key styles a target.
 */
function rootChannelSources(
  layers: readonly object[],
  parts: ReadonlySet<string>,
  states: Readonly<Record<string, StateDeclaration>>,
): string[] {
  const sources = new Set<string>()
  for (const layer of layers)
    for (const key of Object.keys(layer ?? {})) {
      const cross = /^([^:@[\]$]+):([^:]+)$/.exec(key)
      if (!cross) continue
      const [, written, state] = cross as unknown as [string, string, string]
      const sibling = written.endsWith('~')
      const source = sibling ? written.slice(0, -1) : written
      if (!parts.has(source)) continue
      const relation: StateRelation = sibling ? 'sibling' : 'ancestor'
      if (Object.hasOwn(states, state)) {
        if (!stateRelations(states[state]).includes(relation))
          throw new Error(
            undeclaredRelationMessage(key, state, relation, states[state]!),
          )
      } else if (
        state !== 'hover' &&
        !(state === 'focus-within' && relation === 'ancestor')
      )
        continue
      sources.add(source)
    }
  return [...sources].sort()
}
/** Shared declaration compiler. Its result contains only immutable declaration
 * data and semantic facts; CSS selectors/classes and host state are adapters. */
export function compileRules(
  system: TokenSystem<AnyDeclaration>,
  rules: Readonly<Record<string, unknown>>,
  platform: 'web' | 'native',
): CompiledPlan {
  const cached = cache.get(rules)?.get(system)?.get(platform)
  if (cached) return cached
  const prepared = resolvePlatformKeys(rules, platform)
  const preparedPlan = cache.get(prepared)?.get(system)?.get(platform)
  if (preparedPlan) {
    rememberPlan(rules, system, platform, preparedPlan)
    return preparedPlan
  }
  const normalized = sharedRuntimeNormalization(prepared, !!system.id, platform)
  const layers = normalized.layers
  const operations: DeclarationOperation[] = []
  const extensions: DeclarationOperation[] = []
  let nextOrder = 0
  const kinds: Record<string, string> = {}
  const requiredExtensions = new Set<string>()
  const append = (
    rule: RuleObject,
    predicate: Predicate,
    path: readonly string[],
    query = false,
  ) => {
    predicate = specializePlatform(predicate, platform)
    if (predicate === FALSE) return
    if (platform === 'native') refuseContextStates(predicate)
    for (const [part, style] of Object.entries(rule)) {
      // A pseudo element is web-only: a native host has none to style.
      if (splitPseudoPart(part)) {
        if (platform === 'native') continue
        requiredExtensions.add('$pseudoElements')
      }
      const entries: readonly TokenOperation[] = style[TOKEN_OPERATIONS] ?? []
      for (const entry of entries) {
        if (entry.key === '$$type' || entry.key === '$kind') {
          kinds[part] = String(entry.value)
          continue
        }
        // A context marker is host metadata, not a style: the CSS backend
        // writes it as marker classes and a native host provides it to the
        // tree, so no backend is required to accept it.
        const marker = entry.key === '$$context'
        const extension =
          marker ||
          ['$grid', '$area', '$webRules', 'className'].includes(entry.key)
        if (extension && !marker) requiredExtensions.add(entry.key)
        const order = nextOrder++
        const cross =
          path.length >= 1 && typeof path[0] === 'string'
            ? /^([^:@[\]]+):([^:]+)$/.exec(path[0])
            : null
        const state = cross?.[2]
        const source = cross?.[1]?.replace(/~$/, '')
        const scope: StateRelation = cross?.[1]?.endsWith('~')
          ? 'sibling'
          : 'ancestor'
        const states = (system.system.states ?? {}) as Record<
          string,
          StateDeclaration
        >
        const rootKey =
          source &&
          source !== hostPart(part) &&
          state &&
          Object.hasOwn(layers[entry.layer] ?? {}, path[0]!)
        // A declared state answers through a relation only when the system
        // declares that relation: it emits no channel CSS otherwise.
        if (
          rootKey &&
          Object.hasOwn(states, state) &&
          !stateRelations(states[state]).includes(scope)
        )
          throw new Error(
            undeclaredRelationMessage(path[0]!, state, scope, states[state]!),
          )
        const legacyChannel =
          rootKey &&
          (state === 'hover' ||
            (state === 'focus-within' && scope === 'ancestor') ||
            Object.hasOwn(states, state))
            ? { source, state, scope: scope as 'ancestor' | 'sibling' }
            : undefined
        const operation: DeclarationOperation = {
          token: entry.key,
          value: entry.value,
          predicate,
          origin: {
            id: '',
            part,
            path: [...path, part, entry.key],
            token: entry.key,
            layer: entry.layer,
            order,
            ...(query ? { query: true as const } : {}),
            ...(legacyChannel ? { legacyChannel } : {}),
          },
        }
        ;(extension ? extensions : operations).push(operation)
        if (typeof system.system[entry.key]?.pseudoRules === 'function') {
          requiredExtensions.add('$pseudoRules')
          extensions.push({
            ...operation,
            token: '$pseudoRules',
            value: { token: entry.key, value: entry.value },
          })
        }
      }
    }
  }
  append(normalized.list['']?.rule ?? {}, TRUE, [])
  const declaredStates = (system.system.states ?? {}) as Record<
    string,
    StateDeclaration
  >
  for (const entry of normalized.ordered) {
    for (const key of entry.conditions.keys())
      checkChannelKey(key, declaredStates)
    const operands = [...entry.conditions].map(([key, values]) =>
      conditionPredicate(key, values),
    )
    if (entry.predicate) operands.push(queryPredicate(entry.predicate))
    append(
      entry.rule,
      { op: 'all', operands },
      [...entry.conditions.keys(), ...(entry.predicate ? ['query'] : [])],
      !!entry.predicate,
    )
  }
  const channelSources = rootChannelSources(
    layers,
    normalized.elementSet,
    declaredStates,
  )
  if (platform === 'web') validateGridDeclarations(prepared, extensions)
  if (system.id)
    for (const part of normalized.elementSet)
      if (!splitPseudoPart(part)) kinds[part] ??= 'view'
  // Override layers are authoritative even when legacy nested traversal was
  // deferred beyond a later unconditional occurrence by the spelling adapter.
  operations.sort((left, right) => left.origin.layer - right.origin.layer)
  extensions.sort((left, right) => left.origin.layer - right.origin.layer)
  const id = `${system.id ?? 'legacy'}-${digest(JSON.stringify({ operations, kinds, extensions, channelSources }))}`
  for (const entry of [...operations, ...extensions])
    (entry.origin as { id: string }).id = `${id}/${entry.origin.order}`
  // These containers were just created by this compiler. Freeze them directly
  // rather than deep-cloning the complete plan and every shared TRUE predicate.
  // Author-provided token values still cross an immutable snapshot boundary.
  // Origins are certified snapshots too, so every later resolve carries them
  // by identity instead of copying them.
  const predicates = new Map<Predicate, Predicate>()
  const origins = new Map<DeclarationOrigin, DeclarationOrigin>()
  const freezeOperation = (
    operation: DeclarationOperation,
  ): DeclarationOperation => {
    let predicate = predicates.get(operation.predicate)
    if (!predicate) {
      predicate = immutableSnapshot(operation.predicate)
      predicates.set(operation.predicate, predicate)
    }
    let origin = origins.get(operation.origin)
    if (!origin) {
      const { legacyChannel, source } = operation.origin
      if (legacyChannel) freezeOwned(legacyChannel)
      if (source) freezeOwned(source)
      freezeOwned(operation.origin.path)
      origin = freezeOwned(operation.origin)
      origins.set(operation.origin, origin)
    }
    return freezeOwned({
      ...operation,
      value: immutableSnapshot(operation.value),
      predicate,
      origin,
    })
  }
  const immutableOperations = Object.freeze(operations.map(freezeOperation))
  const immutableExtensions = Object.freeze(extensions.map(freezeOperation))
  const plan: CompiledPlan = Object.freeze({
    id,
    platform,
    parts: Object.freeze(
      [...normalized.elementSet].filter(
        (part) => platform === 'web' || !splitPseudoPart(part),
      ),
    ),
    kinds: Object.freeze(kinds),
    requiredExtensions: Object.freeze([...requiredExtensions]),
    channelSources: Object.freeze(channelSources),
    operations: immutableOperations,
    extensions: immutableExtensions,
    diagnostics: Object.freeze(
      [
        ...shadowDiagnostics(system, immutableOperations, platform),
        ...variantShadowDiagnostics(system, immutableOperations, platform),
      ].map((diagnostic) => Object.freeze(diagnostic)),
    ),
  })
  operationsByPart(plan)
  rememberPlan(rules, system, platform, plan)
  if (prepared !== rules) rememberPlan(prepared, system, platform, plan)
  return plan
}

/** A context state has no native carrier: diagnose it rather than drop it. */
function refuseContextStates(predicate: Predicate): void {
  if (predicate.op === 'atom') {
    const fact = predicate.fact
    if (fact.kind === 'context' && fact.state !== undefined)
      throw new Error(
        `Toned: '@within ${fact.name}:${fact.state}' reads a provider state, which native cannot track across components: put it under '@platform web'`,
      )
  } else if (predicate.op === 'not') refuseContextStates(predicate.operand)
  else for (const operand of predicate.operands) refuseContextStates(operand)
}

function rememberPlan(
  rules: object,
  system: object,
  platform: 'web' | 'native',
  plan: CompiledPlan,
): void {
  let systems = cache.get(rules)
  if (!systems) {
    systems = new WeakMap()
    cache.set(rules, systems)
  }
  let platforms = systems.get(system)
  if (!platforms) {
    platforms = new Map()
    systems.set(system, platforms)
  }
  platforms.set(platform, plan)
}

/** Only prove conjunction/subset relationships. General Boolean implication is
 * deliberately not guessed, and token resolvers are never probed for footprints. */
function conjunction(predicate: Predicate): Fact[] | undefined {
  if (predicate.op === 'atom') return [predicate.fact]
  if (predicate.op !== 'all') return undefined
  const children = predicate.operands.map(conjunction)
  return children.some((child) => !child)
    ? undefined
    : (children.flat() as Fact[])
}

function implies(earlier: readonly Fact[], later: Fact): boolean {
  if (later.kind === 'variant' && !later.values.length) return true
  return earlier.some((fact) => {
    if (fact.kind !== 'variant' || later.kind !== 'variant')
      return JSON.stringify(fact) === JSON.stringify(later)
    return (
      fact.axis === later.axis &&
      fact.values.length > 0 &&
      fact.values.every((value) => later.values.includes(value))
    )
  })
}

function footprint(
  system: TokenSystem<AnyDeclaration>,
  operation: DeclarationOperation,
  platform: 'web' | 'native',
): readonly string[] {
  if (operation.token === 'style' || operation.token === '$style')
    return Object.keys((operation.value ?? {}) as object).flatMap((field) =>
      logicalFields(field, {
        platform,
        ...system.system.layoutContext,
        canonicalFields: !!system.id,
      }),
    )
  const token = system.system[operation.token] as
    | { properties?: readonly string[] }
    | undefined
  return (token?.properties ?? []).flatMap((field) =>
    logicalFields(field, {
      platform,
      ...system.system.layoutContext,
      canonicalFields: !!system.id,
    }),
  )
}

/**
 * A variant that sets a field with no condition of its own, after the part
 * set the same field under a media, container or state condition in the same
 * layer: later declarations win, so wherever the variant applies the part's
 * conditional value never does. That is the rule, but a Tailwind-style merge
 * keeps the base's `md:` value, so the pair is reported with the fix: repeat
 * the condition inside the variant.
 */
function variantShadowDiagnostics(
  system: TokenSystem<AnyDeclaration>,
  operations: readonly DeclarationOperation[],
  platform: 'web' | 'native',
): ShadowDiagnostic[] {
  const diagnostics: ShadowDiagnostic[] = []
  // Facts (platform blocks are not conditions) and fields once per operation,
  // grouped by part: a part never shadows another part.
  type Entry = {
    operation: DeclarationOperation
    facts: readonly Fact[]
    fields: readonly string[]
  }
  const byPart = new Map<string, Entry[]>()
  for (const operation of operations) {
    const facts = conjunction(operation.predicate)
    if (!facts) continue
    const written = footprint(system, operation, platform)
    const entries = byPart.get(operation.origin.part) ?? []
    entries.push({
      operation,
      facts: facts.filter((fact) => fact.kind !== 'platform'),
      // A token that declares no `properties` footprint is compared by name.
      fields: written.length ? written : [operation.token],
    })
    byPart.set(operation.origin.part, entries)
  }
  for (const entries of byPart.values()) {
    const conditioned: Entry[] = []
    for (const later of entries) {
      const variantOnly = later.facts.every((fact) => fact.kind === 'variant')
      // Only a width (`'@md'`, a container step) is where an author expects
      // the part's value to survive a variant; a variant replacing a state or
      // context look (`':open'`, `'@within prose'`) is the usual reset.
      if (
        later.facts.length &&
        later.facts.every((f) => f.kind === 'media' || f.kind === 'container')
      )
        conditioned.push(later)
      if (!later.facts.length || !variantOnly) continue
      for (const earlier of conditioned) {
        if (earlier.operation.origin.layer !== later.operation.origin.layer)
          continue
        const wanted = [...later.facts, ...earlier.facts]
        for (const field of earlier.fields) {
          if (!later.fields.includes(field)) continue
          // The variant restates the field under the part's condition.
          const restated = entries.some(
            (other) =>
              other.fields.includes(field) &&
              wanted.every((fact) => implies(other.facts, fact)),
          )
          if (
            !restated &&
            !sameWrite(earlier.operation, later.operation, field)
          )
            diagnostics.push({
              code: 'variant-shadows-condition',
              field,
              earlier: earlier.operation.origin,
              later: later.operation.origin,
            })
        }
      }
    }
  }
  return diagnostics
}

/** Whether two operations write the same value to `field`: the same token
 * with an equal value, or `$style` blocks giving the field the same value. A
 * variant that matches the part's conditional value overrides nothing. */
function sameWrite(
  earlier: DeclarationOperation,
  later: DeclarationOperation,
  field: string,
): boolean {
  const isStyle = (token: string) => token === 'style' || token === '$style'
  if (isStyle(earlier.token) && isStyle(later.token)) {
    const a = (earlier.value ?? {}) as Record<string, unknown>
    const b = (later.value ?? {}) as Record<string, unknown>
    return (
      Object.hasOwn(a, field) &&
      Object.hasOwn(b, field) &&
      a[field] === b[field]
    )
  }
  return earlier.token === later.token && earlier.value === later.value
}

function shadowDiagnostics(
  system: TokenSystem<AnyDeclaration>,
  operations: readonly DeclarationOperation[],
  platform: 'web' | 'native',
): ShadowDiagnostic[] {
  const diagnostics: ShadowDiagnostic[] = []
  // A part cannot shadow another part. Prepare facts/footprints once, then
  // compare only its own later writes while retaining global diagnostic order.
  const prepared = operations.map((operation) => ({
    operation,
    facts: conjunction(operation.predicate),
    fields: footprint(system, operation, platform),
    partIndex: 0,
  }))
  const byPart = new Map<string, typeof prepared>()
  for (const entry of prepared) {
    const part = entry.operation.origin.part
    const candidates = byPart.get(part) ?? []
    entry.partIndex = candidates.length
    candidates.push(entry)
    byPart.set(part, candidates)
  }
  for (const earlier of prepared) {
    const before = earlier.facts
    if (!before?.length || !earlier.fields.length) continue
    const candidates = byPart.get(earlier.operation.origin.part)!
    for (
      let index = earlier.partIndex + 1;
      index < candidates.length;
      index++
    ) {
      const later = candidates[index]!
      const after = later.facts
      if (
        !after ||
        !later.fields.length ||
        !after.every((fact) => implies(before, fact))
      )
        continue
      for (const field of earlier.fields) {
        if (later.fields.includes(field))
          diagnostics.push({
            code: 'shadowed-field',
            field,
            earlier: earlier.operation.origin,
            later: later.operation.origin,
          })
      }
    }
  }
  return diagnostics
}

export function resolvePlan(
  plan: CompiledPlan,
  system: TokenSystem<AnyDeclaration>,
  tokens: Tokens,
  facts: Facts = {},
  options: {
    preserveConditions?: boolean
    evaluate?: boolean
    part?: string
    /** Explicit backend capability acceptance; payloads remain in plan.extensions. */
    extensions?: readonly string[]
    /** Adapter compatibility may specialize legacy source facts before reduction. */
    predicate?: (operation: DeclarationOperation) => Predicate
  } = {},
): Readonly<Record<string, readonly ResolvedOperation[]>> {
  const unsupported = plan.requiredExtensions.filter(
    (name) => !options.extensions?.includes(name),
  )
  if (unsupported.length)
    throw new Error(
      `Toned portable resolver: ${unsupported.join(', ')} requires the CSS extension backend`,
    )
  const names = options.part === undefined ? plan.parts : [options.part]
  const parts: Record<string, ResolvedOperation[]> = Object.fromEntries(
    names.map((part) => [part, []]),
  )
  const operations =
    options.part === undefined
      ? plan.operations
      : (operationsByPart(plan)[options.part] ?? [])
  for (const operation of operations) {
    const selectedPredicate =
      options.predicate?.(operation) ?? operation.predicate
    const predicate =
      options.evaluate === false
        ? selectedPredicate
        : evaluatePredicate(
            selectedPredicate,
            facts,
            plan.platform,
            options.preserveConditions,
            // A pseudo element's states are its host's.
            hostPart(operation.origin.part),
          )
    if (predicate === FALSE) continue
    const fields = resolveToken(
      system as TokenSystem<TokenStyleDeclaration>,
      operation.token,
      operation.value,
      tokens,
      plan.platform,
    )
    for (const [field, value] of Object.entries(fields)) {
      parts[operation.origin.part]!.push(
        freezeOwned({
          field,
          value,
          tokenValue: operation.value,
          predicate,
          origin: operation.origin,
        }),
      )
    }
  }
  // Plan data is already certified; only resolver output and reduced
  // predicates are snapshotted, and these fresh containers frozen in place.
  for (const part in parts) freezeOwned(parts[part]!)
  return freezeOwned(parts)
}

export function foldOperations(operations: readonly ResolvedOperation[]) {
  const style: Record<string, unknown> = {}
  let className: string | undefined
  for (const operation of operations) {
    if (operation.value === undefined) continue
    if (
      operation.predicate !== TRUE &&
      !(
        operation.predicate.op === 'all' &&
        operation.predicate.operands.length === 0
      )
    )
      throw new Error('Toned: symbolic predicates need a build-backed backend')
    if (operation.field === 'className')
      className = [className, operation.value].filter(Boolean).join(' ')
    else style[operation.field] = operation.value
  }
  return { style, ...(className ? { className } : {}) }
}

/** Inspect winners and every competing write without retaining host objects. */
export function explain(
  plan: CompiledPlan,
  system: TokenSystem<AnyDeclaration>,
  tokens: Tokens,
  facts: Facts = {},
) {
  const parts = resolvePlan(
    plan.requiredExtensions.length ? { ...plan, requiredExtensions: [] } : plan,
    system,
    tokens,
    facts,
  )
  return immutableSnapshot({
    plan: plan.id,
    diagnostics: plan.diagnostics,
    parts: Object.fromEntries(
      Object.entries(parts).map(([part, operations]) => {
        const fields: Record<
          string,
          {
            value: unknown
            winner: DeclarationOrigin
            writes: DeclarationOrigin[]
          }
        > = {}
        for (const operation of operations) {
          const writes = fields[operation.field]?.writes ?? []
          writes.push(operation.origin)
          fields[operation.field] = {
            value: operation.value,
            winner: operation.origin,
            writes,
          }
        }
        return [part, fields]
      }),
    ),
  })
}
