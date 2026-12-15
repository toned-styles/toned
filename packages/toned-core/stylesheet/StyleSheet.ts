import { resolveCssPlan } from '../backends/css/plan.ts'
import type { ResolvedProps } from '../backends/index.ts'
import {
  compileRules,
  foldOperations,
  resolvePlan,
  type ShadowDiagnostic,
} from '../core/plan.ts'
import { evaluatePredicate, TRUE } from '../core/predicates.ts'
import { resolveTokenStyle } from '../core/resolve.ts'
import { gridRegistrations } from '../grid/validation.ts'
import {
  createHostIntegration,
  eventState,
  type HostIntegration,
} from '../hosts/index.ts'
import {
  animationTokens,
  lowerNativeAnimation,
  animationOf,
  recordAnimation,
} from '../system/animations.ts'
import { getConfig } from '../system/config.ts'
import { answersAny, type Contexts, isWithinKey } from '../system/contexts.ts'
import { assertDeclaredCssVariables } from '../system/css-variables.ts'
import type { SystemOptions } from '../system/definition.ts'
import {
  normalizeDeclarations,
  validateDeclarations,
} from '../system/normalize.ts'
import type { StateDeclaration } from '../system/states.ts'
import { assertDeclaredWidths } from '../system/widths.ts'
import type {
  AnimationInput,
  Config,
  ElementType,
  ExtractElements,
  InferElementType,
  ModType,
  PickString,
  PreVariantsStylesheet,
  TokenStyleDeclaration,
  TokenSystem,
  Tokens,
} from '../types/index.ts'
import type { AnyDeclaration } from '../types/system.ts'
import { collectAdHocConditions } from '../utils/conditions.ts'
import { immutableSnapshot, isImmutableSnapshot } from '../utils/immutable.ts'
import { resolvePlatformKeys } from '../utils/platform.ts'
import { PSEUDO_SIGNATURE_SEPARATOR, PSEUDO_STATES } from '../utils/pseudo.ts'
import {
  SYMBOL_DEFAULTS,
  SYMBOL_INIT,
  SYMBOL_REF,
  SYMBOL_VARIANTS,
} from '../utils/symbols.ts'
import { isDev, warnOnce } from '../utils/warn.ts'
import {
  prepareHostRelease,
  recordHostCommit,
  releaseHost,
  setStyles,
} from './applyStyles.ts'
import {
  type ControllerPlan,
  controllerPlan,
  evaluateControllerConditions,
} from './controller-plan.ts'
import { recordDerivation } from './derivations.ts'
import { sharedMatcher } from './matcher/sharedMatcher.ts'
import { type ContainerSizes, MountedFamily } from './mounted-family.ts'
import { assertOverrideMetadata } from './overrideValidation.ts'
import { registerStylesheetPlan } from './plans.ts'
import { type Relation, relationFactKey } from './relations.ts'
import { declarationLayers } from './removals.ts'
import { APPLY_OVERRIDE, RULE_LAYERS } from './rule-protocol.ts'
import type { StyleMatcher } from './StyleMatcher.ts'
import {
  deepMerge,
  mergeRules,
  processVariantRules,
} from './variantProcessing.ts'
import { createVariantSelector } from './variantSelector.ts'

// oxlint-disable-next-line typescript/no-explicit-any -- internal type alias for dynamic stylesheet values
type AnyValue = any

function sameBridgeProps(
  first?: Record<string, string>,
  second?: Record<string, string>,
): boolean {
  if (first === second) return true
  if (!first || !second) return false
  const keys = Object.keys(first)
  return (
    keys.length === Object.keys(second).length &&
    keys.every((key) => first[key] === second[key])
  )
}

/** Own string and symbol keys hold identical values, except those skipped. */
function sameRecord(first: object, second: object, skip?: string): boolean {
  const keys = Reflect.ownKeys(first)
  if (keys.length !== Reflect.ownKeys(second).length) return false
  return keys.every(
    (key) =>
      key === skip ||
      (Object.hasOwn(second, key) &&
        Reflect.get(first, key) === Reflect.get(second, key)),
  )
}

type OutputScope = WeakMap<object, Map<string | undefined, AnyValue>>
type ModeScopes = Map<string, OutputScope>

/** Resolved outputs shared by every controller of one immutable output context:
 * rules, system, token snapshot, frozen backend and output modes. Each level is
 * weak on an immutable identity, the matched declaration is a weak key, and the
 * per-declaration map holds one entry per plan part, so the plan bounds it.
 * Output modes are finite configuration; the mode map is capped as a backstop. */
const SHARED_OUTPUTS = new WeakMap<
  object,
  WeakMap<object, WeakMap<object, WeakMap<object, ModeScopes>>>
>()
const NO_BACKEND = {}
const MAX_MODE_SCOPES = 32

function weakLevel<K extends object, V>(
  map: WeakMap<K, V>,
  key: K,
  create: () => V,
): V {
  let value = map.get(key)
  if (value === undefined) {
    value = create()
    map.set(key, value)
  }
  return value
}

/** The shared scope for this context, or undefined when an input is mutable. */
function sharedOutputScope(
  rules: object,
  ref: object,
  tokens: Tokens,
  config: Config,
): OutputScope | undefined {
  const backend = config.backend
  if (!isImmutableSnapshot(tokens) || (backend && !Object.isFrozen(backend)))
    return undefined
  const systems = weakLevel(SHARED_OUTPUTS, rules, () => new WeakMap())
  const snapshots = weakLevel(systems, ref, () => new WeakMap())
  const backends = weakLevel(snapshots, tokens, () => new WeakMap())
  const modes = weakLevel(
    backends,
    backend ?? NO_BACKEND,
    (): ModeScopes => new Map(),
  )
  const bridge = config.bridgeProps
  const key = JSON.stringify([
    config.platform,
    config.useClassName,
    config.mediaMode,
    config.pseudoMode,
    bridge ? Object.entries(bridge) : null,
  ])
  let scope = modes.get(key)
  if (!scope) {
    if (modes.size >= MAX_MODE_SCOPES) modes.clear()
    scope = new WeakMap()
    modes.set(key, scope)
  }
  return scope
}

const EMPTY_CONTAINER_NAMES: readonly string[] = Object.freeze([])

type ElementKey = string

type ApplyContext = { triggerKey?: string; pseudo?: string }
const ATTACHMENTS = new WeakMap<
  object,
  WeakMap<object, { owner: Base; generation: object }>
>()
const HOST_CLEANUPS = new WeakMap<object, WeakMap<object, Set<() => void>>>()

// Bundlers replace `process.env.NODE_ENV`; fall back to non-production when the
// global is unavailable so dev-only warnings still surface in browser bundles.
const IS_PRODUCTION =
  (globalThis as AnyValue)?.process?.env?.NODE_ENV === 'production'

type ElementStyle = AnyValue

type StyleDecl = Record<ElementKey, ElementStyle>
const EMPTY_DECLARATION = Object.freeze({})

// ModState represents the current state of modifiers (variants, media queries, pseudo-states)
// Kept as AnyValue because keys are dynamic: variant names, breakpoint keys, and element:pseudo combinations
type ModState = AnyValue

/** The element keys of a rules object — selectors, pseudo keys and the
 * variants symbol are not elements. */
function elementNamesOf(rules: AnyValue): Set<string> {
  const variantSymbolStr = SYMBOL_VARIANTS.toString()
  const names = new Set<string>()
  for (const key in rules as object) {
    if (
      key[0] !== '[' &&
      !key.includes(':') &&
      key !== 'prototype' &&
      key !== variantSymbolStr
    ) {
      names.add(key)
    }
  }
  return names
}

/**
 * Merge an override's variant rules into a sheet's own table.
 *
 * Selector keys sort their axes and values canonically. The sheet and an
 * override therefore agree whether a caller writes $.size('sm').variant('ghost')
 * or $.variant('ghost').size('sm'); no sheet-specific axis seeding is required.
 *
 * Where a matcher exists in both, the override's element rules merge onto the
 * sheet's, property by property, so an override changes what it names and
 * leaves the rest of that matcher standing. A matcher only the override has
 * is appended.
 */
function mergeOverrideVariants(
  sheetVariants: AnyValue,
  variantsArg: ($: AnyValue, q?: AnyValue) => AnyValue,
  baseRules: AnyValue,
  q?: AnyValue,
  defaultKind?: string,
): AnyValue {
  const existing = sheetVariants ?? {}
  const incoming = processVariantRules(
    variantsArg(createVariantSelector([], { rejectDuplicates: true }), q),
    baseRules,
    defaultKind,
  )

  const merged: AnyValue = { ...existing }
  for (const key in incoming) {
    const before = merged[key]
    delete merged[key]
    const after = incoming[key]
    if (
      !before ||
      typeof before !== 'object' ||
      !after ||
      typeof after !== 'object'
    ) {
      merged[key] = after
      continue
    }
    const entry: AnyValue = { ...before }
    for (const el in after) {
      const incomingEl = after[el]
      const existingEl = entry[el]
      entry[el] =
        existingEl &&
        typeof existingEl === 'object' &&
        incomingEl &&
        typeof incomingEl === 'object'
          ? { ...existingEl, ...incomingEl }
          : incomingEl
    }
    merged[key] = entry
  }
  return merged
}

/** Composition copies the sheet's current declared defaults. Prepare removals
 * before merging authoritative layers so null cannot resurrect an older value. */
function compositionDefaults(
  rules: AnyValue,
  layers: readonly AnyValue[],
): AnyValue {
  if (!layers.length) return rules
  const source = { ...rules }
  Object.defineProperty(source, RULE_LAYERS, { value: layers })
  return declarationLayers(source).reduce(
    (merged, layer) => deepMerge(merged, layer),
    {},
  )
}

/** A root key that scopes rules (a condition, a state, a named variant)
 * rather than naming a part. */
const isScopeKey = (key: string) =>
  key.startsWith('@') ||
  key.startsWith('[') ||
  key.startsWith('$named$_') ||
  key.includes(':')

/** An extension restyles the parts a sheet has; it does not add any. */
function assertKnownParts(extension: AnyValue, parts: ReadonlySet<string>) {
  if (!extension || typeof extension !== 'object') return
  for (const key of Object.keys(extension)) {
    if (key === '$compose' || isScopeKey(key) || parts.has(key)) continue
    throw new Error(
      `Toned: extend() restyles the parts a sheet has, and "${key}" is not one of them (${[...parts].join(', ')}). Declare a new part in its own stylesheet.`,
    )
  }
}

export function createStylesheet<
  S extends TokenStyleDeclaration,
  _Mods extends ModType,
  T,
>(
  ref: TokenSystem<S>,
  rules: T,
  variantRules?: AnyValue,
  overrideLayers: AnyValue[] = [],
  defaults: Readonly<Record<string, unknown>> = {},
): PreVariantsStylesheet<
  S,
  // Element name → its declared `$$type` — see the note on StylesheetType.
  // `.variants()` routes back through here, so both entry points must record
  // the same thing or an override's typing depends on whether the sheet
  // declared variants.
  { [K in PickString<ExtractElements<T>>]: InferElementType<T, K> },
  PickString<ExtractElements<T>>
> {
  for (const [axis, value] of Object.entries(defaults)) {
    if (
      value === undefined ||
      value === null ||
      !['string', 'number', 'boolean'].includes(typeof value)
    )
      throw new Error(
        `Toned: variant default ${axis} must be a defined scalar value`,
      )
  }
  const declared = {
    bridges: ref.config?.bridges,
    contexts: ref.config?.contexts,
    animations: animationTokens(ref.tokens, ref.config?.animations),
  }
  rules = normalizeDeclarations(rules, declared)
  variantRules = normalizeDeclarations(variantRules, declared)
  // Merge base rules with variants - StyleMatcher handles the format directly
  const mergedRules = { ...mergeRules(rules, variantRules) }
  if (overrideLayers.length)
    Object.defineProperty(mergedRules, RULE_LAYERS, {
      value: overrideLayers,
      enumerable: true,
    })
  if (ref.id) validateDeclarations(mergedRules, ref.config ?? {})
  if (ref.id && isDev())
    assertDeclaredCssVariables(
      mergedRules,
      ref.id,
      ref.config?.externalCssVariables,
    )

  // The build reads only the system, so every ad-hoc width this sheet uses
  // must be declared there (system/widths.ts); an undeclared one would get no
  // CSS. The atoms are still registered on the ref for compatibility.
  const atoms = new Set<string>()
  collectAdHocConditions(mergedRules, atoms)
  if (atoms.size) {
    const declared = ref.system as SystemOptions | undefined
    assertDeclaredWidths(atoms, declared?.widths, declared?.containers)
    for (const atom of atoms) ref.usedConditions?.add(atom)
  }

  class LocalBase extends Base {}

  // Get element keys (excluding selectors) - inline filter for performance
  const variantSymbolStr = SYMBOL_VARIANTS.toString()
  for (const elementKey in rules as object) {
    // Skip selectors and internal properties
    if (
      elementKey[0] === '[' ||
      elementKey.includes(':') ||
      elementKey === 'prototype' ||
      elementKey === variantSymbolStr
    )
      continue
    // Compatibility accessors must not replace controller methods. Public
    // React snapshots project every part independently of this namespace.
    if (elementKey in Base.prototype) continue
    Object.defineProperty(LocalBase.prototype, elementKey, {
      get(this: LocalBase) {
        const result = this.config.getProps.call(this, elementKey)
        return result
      },
    })
  }

  const derive = (
    extensionRules: AnyValue,
    variantsArg?: ($: AnyValue, q?: AnyValue) => AnyValue,
    nextDefaults: Readonly<Record<string, unknown>> = defaults,
  ): AnyValue => {
    const extension = normalizeDeclarations(
      typeof extensionRules === 'function'
        ? extensionRules(ref.q)
        : extensionRules,
      declared,
    )
    const parts = elementNamesOf(rules)
    assertKnownParts(extension, parts)
    assertOverrideMetadata(extension, parts)
    const authoredVariants = variantsArg?.(
      createVariantSelector([], { rejectDuplicates: true }),
      ref.q,
    )
    assertOverrideMetadata(authoredVariants, parts)
    const variants = authoredVariants
      ? processVariantRules(
          authoredVariants,
          () => compositionDefaults(rules, [...overrideLayers, extension]),
          ref.id ? 'view' : undefined,
        )
      : undefined
    const layer = mergeRules(
      extension,
      normalizeDeclarations(variants, declared),
    )
    const derived = createStylesheet<S, _Mods, T>(
      ref,
      rules,
      variantRules,
      [...overrideLayers, layer],
      nextDefaults,
    )
    recordDerivation(derived, {
      from: stylesheet,
      // A snapshot: a later change to the caller's object must not reach a replay.
      rules:
        typeof extensionRules === 'function'
          ? extensionRules
          : immutableSnapshot(extensionRules),
      ...(variantsArg ? { variants: variantsArg } : {}),
      ...(nextDefaults === defaults ? {} : { defaults: nextDefaults }),
    })
    return derived
  }

  const hasDefaults = Object.keys(defaults).length > 0
  const stylesheet = Object.assign({
    [SYMBOL_REF]: ref,
    [SYMBOL_DEFAULTS]: Object.freeze({ ...defaults }),
    [SYMBOL_INIT]: (config: Config, modsState: ModState) => {
      return new LocalBase({
        // Base is system-agnostic at runtime; S is only meaningful to callers.
        ref: ref as AnyValue,
        rules: mergedRules,
        config,
        modsState: hasDefaults
          ? {
              ...defaults,
              ...Object.fromEntries(
                Object.entries(modsState ?? {}).filter(
                  ([, value]) => value !== undefined,
                ),
              ),
            }
          : modsState,
      })
    },
    // Add variants method for chaining
    variants: <M extends ModType>(
      variantsArg: AnyValue,
      variantOptions?: { defaults?: Record<string, unknown> },
    ): AnyValue => {
      const callback =
        typeof variantsArg === 'function' ? variantsArg : () => variantsArg
      const nextDefaults = { ...defaults, ...variantOptions?.defaults }
      // A derived sheet's variants are written after its extension, so they
      // join the top layer rather than the base table underneath it.
      if (overrideLayers.length) return derive({}, callback, nextDefaults)
      const variants = mergeOverrideVariants(
        variantRules,
        callback,
        () => compositionDefaults(rules, overrideLayers),
        ref.q,
        ref.id ? 'view' : undefined,
      )
      return createStylesheet<S, M, T>(
        ref,
        rules,
        variants,
        overrideLayers,
        nextDefaults,
      )
    },
    // Derivation is one verb. The extension is a complete precedence layer
    // above everything the sheet already says, its variants included: what is
    // written last wins. No resolver probes or ambient theme reads occur
    // during authoring.
    extend: derive,
    [APPLY_OVERRIDE]: derive,
  })

  if (!IS_PRODUCTION && ref.id) {
    for (const diagnostic of compileRules(ref, mergedRules, 'web')
      .diagnostics) {
      warnOnce(
        `shadow:${diagnostic.earlier.id}:${diagnostic.later.id}:${diagnostic.field}`,
        diagnostic.code === 'variant-shadows-condition'
          ? variantShadowMessage(diagnostic, mergedRules)
          : `${diagnostic.later.part}.${diagnostic.field}: later declaration ${diagnostic.later.path.join(' / ')} shadows the earlier compound ${diagnostic.earlier.path.join(' / ')}; source order wins. Use renderer.explain(sheet, inputs) to inspect all writes.`,
      )
    }
  }
  registerStylesheetPlan(stylesheet, {
    ref: ref as AnyValue,
    rules: mergedRules,
    parts: Object.freeze([...elementNamesOf(rules)]),
  })
  return stylesheet
}

/**
 * The development warning for a variant that overrides the part's own
 * conditional value (core/plan.ts, `variant-shadows-condition`), written in
 * the author's spelling: the variant's key, the part's condition keys and the
 * nested block to add.
 */
function variantShadowMessage(
  diagnostic: ShadowDiagnostic,
  rules: Readonly<Record<PropertyKey, unknown>>,
): string {
  const { earlier, later, field } = diagnostic
  const part = later.part
  // A cross-part key is stored `<part>:<state>`; inside the part it is ':state'.
  const conditions = earlier.path
    .slice(0, earlier.path.lastIndexOf(part))
    .map((key) => (key.startsWith(`${part}:`) ? key.slice(part.length) : key))
  const axes = new Set(later.path.slice(0, later.path.lastIndexOf(part)))
  const variant =
    Object.keys(rules).find(
      (key) =>
        key.startsWith('[') &&
        [...axes].every((axis) => key.includes(`[${axis}=`)) &&
        Object.hasOwn((rules[key] ?? {}) as object, part),
    ) ?? [...axes].map((axis) => `[${axis}=…]`).join('')
  const token = later.token
  const leaf =
    token === '$style' || token === 'style'
      ? `$style: { ${field}: … }`
      : `${token}: …`
  const nested = conditions.reduceRight(
    (inner, key) => `'${key}': { ${inner} }`,
    leaf,
  )
  return `${part}.${field}: the variant '${variant}' sets it with no condition after the part's ${conditions.map((key) => `'${key}'`).join(' / ')} value, so wherever the variant applies its value wins there too (later declarations win). Repeat the condition inside the variant to keep a different value under it: '${variant}': { ${part}: { ${nested} } }.`
}

/*
 * `Base` is the untyped runtime engine — it walks rules dynamically, so it
 * accepts a system of any declaration (see `AnyDeclaration`).
 */
type BaseRef = TokenSystem<AnyDeclaration>
type BaseRules = AnyValue

export class Base {
  private readonly host: HostIntegration
  config: Config

  ref: BaseRef
  rules: BaseRules

  tokens: Tokens

  refs: Record<ElementKey, AnyValue>

  matcher: StyleMatcher
  modsState: ModState
  modsStyle!: StyleDecl
  modsStylePrev!: StyleDecl

  _activeEls: Record<string, Set<AnyValue>> = {}

  // Element keys already warned about unisolated cross-element interaction in
  // multi-instance mode (dev-only; warn once per key).
  private _warnedCrossElement?: Set<ElementKey>

  private readonly controllerPlan: ControllerPlan

  constructor({
    ref,
    rules,
    config,
    modsState,
  }: {
    ref: BaseRef
    rules: BaseRules
    config?: Config
    modsState?: ModState
  }) {
    const resolvedConfig = { ...(config ?? getConfig()) }
    if (resolvedConfig.bridgeProps)
      resolvedConfig.bridgeProps = immutableSnapshot(resolvedConfig.bridgeProps)
    this.config = resolvedConfig
    const backend = this.config.backend
    if (backend) {
      if (backend.requiresBuild && !backend.manifest)
        throw new Error(
          'Toned: backend requires a validated build artifact; use buildTailwind and createTailwindRuntime',
        )
      if (this.config.platform && this.config.platform !== backend.platform) {
        throw new Error(
          `[toned] Backend ${backend.id} targets ${backend.platform}, but the installed host targets ${this.config.platform}`,
        )
      }
      resolvedConfig.platform = backend.platform
      resolvedConfig.mediaMode =
        !backend.browserConditions && this.config.mediaMode === 'css'
          ? 'runtime'
          : this.config.mediaMode
      resolvedConfig.pseudoMode =
        !backend.browserConditions && this.config.pseudoMode === 'css'
          ? 'runtime'
          : this.config.pseudoMode
      resolvedConfig.useClassName =
        backend.id === 'css-vars' && this.config.useClassName
    }

    this.ref = ref
    this.host = createHostIntegration(this.config, ref)
    // '@platform.<name>' keys resolve statically before compilation — matching
    // blocks merge in (and win over siblings), foreign platforms drop. Memoized
    // and identity-preserving, so matcher sharing keys on the resolved tree.
    rules = resolvePlatformKeys(rules, this.config.platform)
    this.rules = rules

    this.tokens = this.config.getTokens()
    this.refs = {}

    const mediaMode =
      this.config.mediaMode ?? (this.config.useMedia ? 'runtime' : false)
    const pseudoMode = this.config.pseudoMode ?? 'runtime'
    // Declared states live on the system ref (`defineSystem` spreads the
    // config, incl. `states`, into `.system`). Their declared relations drive
    // the CSS cross-element channels; absent, only `:hover` cross keys compile
    // to CSS.
    const states = (
      this.ref as {
        system?: { states?: Record<string, StateDeclaration> }
      }
    ).system?.states
    this.matcher = sharedMatcher(
      rules,
      mediaMode === 'css',
      pseudoMode === 'css',
      states,
      this.config.platform,
      !!this.ref.id,
    )

    this.controllerPlan = controllerPlan(this.matcher)

    if (mediaMode === false && this.matcher.hasMediaRules) {
      warnOnce(
        'media-disabled',
        'this stylesheet declares @breakpoint styles, but media handling is off ' +
          "(useMedia defaults to false) — they will be silently dropped. Set { useMedia: true, mediaMode: 'css' } " +
          "(or mediaMode: 'runtime') in setConfig.",
      )
    }

    // Construction is a pure render candidate. Browser listeners start only
    // when a host commits/mounts this controller.
    this.modsState = { ...modsState }
    this.matchStyles()
  }

  private stopMedia?: () => void
  private predecessor?: Base
  private _family?: MountedFamily
  private get family(): MountedFamily {
    this._family ??= new MountedFamily(this)
    return this._family
  }

  private trackedPseudos(part: string): readonly string[] {
    return this.host.semanticStates
      ? (this.controllerPlan.trackedPseudos[part] ?? PSEUDO_STATES)
      : PSEUDO_STATES
  }

  private semanticStateNames(): readonly string[] {
    return this.controllerPlan.semanticStates
  }

  private refreshHostStates(publish = false) {
    const capability = this.host.semanticStates
    if (!capability) return
    const facts: Record<string, boolean> = {}
    let changed = false
    for (const part in this.matcher.interactions) {
      const targets = this.refs[part]
      for (const pseudo of this.trackedPseudos(part)) {
        if (eventState(pseudo.slice(1))) continue
        const key = this.stateKey(part, pseudo)
        const active = new Set<object>()
        if (targets instanceof Set)
          for (const target of targets)
            if (
              this.host.connected(target) &&
              capability.read(target, pseudo.slice(1))
            )
              active.add(target)
        const previous = this._activeEls[key]
        if (
          active.size !== (previous?.size ?? 0) ||
          [...active].some((target) => !previous?.has(target))
        )
          changed = true
        this._activeEls[key] = active
        facts[key] = active.size > 0
      }
    }
    if (publish && changed) {
      // Two sibling hosts can exchange a state while the aggregate fact stays
      // true. Their own signatures still changed and must reach the writer.
      Object.assign(this.modsState, facts)
      this.matchStyles()
      this.modsStylePrev = undefined as AnyValue
      this.applyElementStyles()
    } else Object.assign(this.modsState, facts)
  }

  private startHostStates() {
    this.family.stopStates?.()
    this.family.stopStates = undefined
    if (!this.host.semanticStates) return
    const states = this.semanticStateNames()
    if (!states.length) return
    this.host.semanticStates.validate(states)
    this.refreshHostStates()
    this.family.stopStates = this.host.semanticStates.subscribe(() =>
      this.family.current.refreshHostStates(true),
    )
  }
  private relationQueries(): readonly Relation[] {
    return this.controllerPlan.relations
  }

  private refreshRelations() {
    this.family.relations.batch(() => {
      this.refreshRelationParents()
      this.refreshRelationStates()
    })
  }

  private refreshRelationParents() {
    const { relationHosts, relations } = this.family
    for (const node of relationHosts.keys()) {
      let parent = this.host.parentOf(node)
      const seen = new Set<object>([node])
      while (parent && !relationHosts.has(parent)) {
        if (seen.has(parent))
          throw new Error('Toned: cyclic host parent topology')
        seen.add(parent)
        parent = this.host.parentOf(parent)
      }
      relations.move(node, parent)
    }
  }

  private refreshRelationStates() {
    for (const relation of this.relationQueries()) {
      // These states are event facts; browser matching cannot replace a
      // committed event snapshot (and native hosts have no selector engine).
      if (eventState(relation.state)) continue
      for (const [host, registration] of this.family.relationHosts) {
        if (registration.part !== relation.part) continue
        const active = this.host.readState(host, relation.state)
        this.family.relations.setState(host, relation.state, active)
      }
    }
  }

  private syncRelationFacts() {
    for (const relation of this.relationQueries())
      this.modsState[relationFactKey(relation)] =
        this.family.relations.matches(relation)
  }

  private validateRelationCapabilities() {
    this.host.validateRelations(this.controllerPlan.relationStates)
  }

  private startRelations() {
    for (const stop of this.family.stopRelations) stop()
    this.family.stopRelations = []
    const queries = this.relationQueries()
    if (!queries.length) return
    this.validateRelationCapabilities()
    this.refreshRelations()
    for (const relation of queries) {
      let initial = true
      const stop = this.family.relations.subscribe(relation, (value) => {
        const current = this.family.current
        const key = relationFactKey(relation)
        if (initial) current.modsState[key] = value
        else current.applyState({ [key]: value })
      })
      initial = false
      this.family.stopRelations.push(stop)
    }
    this.family.stopRelations.push(
      this.host.subscribeRelations(
        this.family.relationHosts.keys(),
        () => this.family.current.refreshRelations(),
        () => this.family.relationHosts.keys(),
      ),
    )
  }

  /** Snapshot only; this never changes the previous committed controller. */
  prepare(previous?: Base) {
    this.predecessor = previous
    if (previous) {
      this._family = previous.family
      for (const key in previous._activeEls)
        this._activeEls[key] = new Set(previous._activeEls[key])
      for (const key in previous.modsState) {
        if (key.startsWith('@') || key.includes(':'))
          this.modsState[key] = previous.modsState[key]
      }
      this.matchStyles()
    }
  }

  /**
   * True when committing this prepared candidate would commit exactly what
   * `previous` already holds: the same family, immutable inputs, output
   * configuration, facts and matched declarations, with `previous` still the
   * mounted current controller. A binding may then keep `previous` and skip
   * the commit and its host write-back. Read-only for both controllers.
   */
  equivalentTo(previous: Base): boolean {
    const backend = this.config.backend
    if (
      this.predecessor !== previous ||
      previous.mounts === 0 ||
      previous._family?.current !== previous ||
      this._family !== previous._family ||
      this.rules !== previous.rules ||
      this.ref !== previous.ref ||
      this.matcher !== previous.matcher ||
      this.tokens !== previous.tokens ||
      // Mutable tokens or backends can change output under one identity.
      !isImmutableSnapshot(this.tokens) ||
      (backend !== undefined && !Object.isFrozen(backend)) ||
      !sameRecord(this.config, previous.config, 'bridgeProps') ||
      !sameBridgeProps(this.config.bridgeProps, previous.config.bridgeProps) ||
      !sameRecord(this.modsState, previous.modsState)
    )
      return false
    for (const part of this.matcher.elementSet)
      if (this.modsStyle[part] !== previous.modsStyle[part]) return false
    return true
  }

  /** The controller a render should use: the prepared predecessor when this
   * candidate is equivalent to it, otherwise this candidate. */
  retained(): Base {
    const previous = this.predecessor
    return previous && this.equivalentTo(previous) ? previous : this
  }

  /** Runs in React's layout phase, after declarative host mutations. */
  commit() {
    this.family.current = this
    if (this.predecessor) {
      for (const key in this.predecessor._activeEls) {
        this._activeEls[key] = new Set(this.predecessor._activeEls[key])
      }
      this.predecessor = undefined
    }
    for (const key in this._activeEls) {
      for (const node of this._activeEls[key]!)
        if (!this.host.connected(node)) this._activeEls[key]!.delete(node)
      this.modsState[key] = this._activeEls[key]!.size > 0
    }
    const mediaMode =
      this.config.mediaMode ?? (this.config.useMedia ? 'runtime' : false)
    if (mediaMode === 'runtime' && !this.stopMedia) {
      const media = this.host.connectMedia(this.controllerPlan.keys, (state) =>
        this.applyState(state),
      )
      this.stopMedia = media.stop
      Object.assign(this.modsState, media.state)
      if (this.lastContainerSizes)
        Object.assign(
          this.modsState,
          this.conditionState(this.lastContainerSizes),
        )
    }
    this.startRelations()
    this.startHostStates()
    this.validateHosts()
    this.matchStyles()
    // Theme changes can change output with an identical matching rule set.
    // Host writers perform the final value diff.
    this.modsStylePrev = undefined as AnyValue
    this.applyElementStyles()
  }

  private mounts = 0
  mount() {
    this.mounts++
    this.commit()
    let mounted = true
    return () => {
      if (!mounted) return
      mounted = false
      if (--this.mounts === 0) this.dispose()
    }
  }

  dispose() {
    this.stopMedia?.()
    this.stopMedia = undefined
    const family = this._family
    if (family?.current === this) {
      for (const stop of family.stopRelations) stop()
      family.stopRelations = []
      family.stopStates?.()
      family.stopStates = undefined
    }
  }

  attach(
    elementKey: string,
    node: AnyValue,
    toned: AnyValue,
    caller?: AnyValue,
  ) {
    if (!node) return () => {}
    this.validateRelationCapabilities()
    this.host.semanticStates?.validate(this.semanticStateNames())

    let refs = this.refs[elementKey]
    if (!(refs instanceof Set)) refs = this.refs[elementKey] = new Set()
    refs.add(node)
    const generation = {}
    let owners = ATTACHMENTS.get(node)
    if (!owners) {
      owners = new WeakMap()
      ATTACHMENTS.set(node, owners)
    }
    const partOwner = this.family.partOwner(elementKey)
    // The family entry answers "which controller handles events here"; the
    // part entry tracks this part's own attachment, so a second part of the
    // family on the same element cannot release or replace the first.
    owners.set(this.family, { owner: this, generation })
    owners.set(partOwner, { owner: this, generation })
    this.queueHostValidation(node)
    recordHostCommit(node, toned, caller, partOwner)
    if (this.relationQueries().length) {
      const existing = this.family.relationHosts.get(node)
      if (existing && existing.part !== elementKey) {
        existing.detach()
        this.family.relationHosts.delete(node)
      }
      if (!this.family.relationHosts.has(node))
        this.family.relationHosts.set(node, {
          part: elementKey,
          detach: this.family.relations.register(node, elementKey),
        })
      this.refreshRelations()
      this.syncRelationFacts()
      this.matchStyles()
    }
    const detachHost = this.host.attach(
      node,
      gridRegistrations(this.rules)[elementKey] ?? {},
      (target) => this.queueHostValidation(target),
    )
    // Callback refs are commit work too. A child layout effect can dispatch
    // an event before its parent's layout effect, so its candidate must already
    // know the previously committed interaction state.
    if (this.predecessor) {
      for (const key in this.predecessor._activeEls)
        this._activeEls[key] = new Set(this.predecessor._activeEls[key])
    }
    this.refreshHostStates()
    this.reapplyInteraction(elementKey, node)
    let attached = true
    return () => {
      if (!attached) return
      attached = false
      detachHost?.()
      refs.delete(node)
      if (ATTACHMENTS.get(node)?.get(partOwner)?.generation === generation) {
        this.family.pendingHostValidation.delete(node)
        prepareHostRelease(node, partOwner)
      }
      // React detaches and reattaches callback refs in one commit. Retain
      // transient facts through that handoff, then discard true unmounts.
      queueMicrotask(() => {
        if (ATTACHMENTS.get(node)?.get(partOwner)?.generation !== generation)
          return
        ATTACHMENTS.get(node)?.delete(partOwner)
        // Another part of this family may still be attached to the element.
        if (ATTACHMENTS.get(node)?.get(this.family)?.generation === generation)
          ATTACHMENTS.get(node)?.delete(this.family)
        this.family.hostConditions.delete(node)
        releaseHost(node, partOwner)
        const relationship = this.family.relationHosts.get(node)
        this.family.relationHosts.delete(node)
        relationship?.detach()
        this.pruneEl(elementKey, node)
        const current = this.family.current
        current.pruneEl(elementKey, node)
        const changed: Record<string, boolean> = {}
        for (const pseudo of current.trackedPseudos(elementKey)) {
          const key = `${elementKey}${pseudo}`
          const active = current.anyElementActive(elementKey, pseudo)
          if (current.modsState[key] !== active) changed[key] = active
        }
        if (Object.keys(changed).length) current.applyState(changed)
        current.refreshHostStates(true)
        for (const cleanup of HOST_CLEANUPS.get(node)?.get(this.family) ?? [])
          cleanup()
        HOST_CLEANUPS.get(node)?.delete(this.family)
      })
    }
  }

  validateHosts() {
    for (const key in this.refs) {
      const refs = this.refs[key]
      if (refs instanceof Set)
        for (const node of refs) {
          this.host.validate(node)
          this.family.pendingHostValidation.delete(node)
        }
    }
  }

  /** A committed invalidation signal, independent of variants/style rendering.
   * The revision never changes while flushing: a flush must not trigger itself. */
  get hostValidationRevision(): number {
    return this._family?.hostValidationRevision ?? 0
  }

  subscribeHostValidation(notify: () => void): () => void {
    return this.family.subscribeHostValidation(notify)
  }

  private queueHostValidation(node: object): void {
    this.family.queueHostValidation(node)
  }

  /** Flush committed ref changes after every ancestor ref has attached.
   * Repeated requests validate each queued host once, and subsequent requests
   * return without walking the mounted tree. */
  validatePendingHosts(): void {
    for (const node of this.family.pendingHostValidation) {
      const attachment = ATTACHMENTS.get(node)?.get(this.family)
      // A removed grid owner can invalidate a child whose own ref was retained
      // (including a child from another family). Validate that local edge too;
      // a fully detached child has no host registration and validates as a no-op.
      ;(attachment?.owner ?? this.family.current).host.validate(node)
      this.family.pendingHostValidation.delete(node)
    }
  }

  eventOwner(node: AnyValue): Base {
    return ATTACHMENTS.get(node)?.get(this.family)?.owner ?? this.family.current
  }

  /** Register committed host-local conditions. The adapter subscribes next,
   * then calls refreshHostConditions to catch changes during the handoff.
   * A render candidate only reads sizes; it never replaces a live environment. */
  bindHostConditions(
    part: string,
    node: object,
    readSizes: () => ContainerSizes,
  ): () => void {
    const registration = { part, readSizes }
    this.family.hostConditions.set(node, registration)
    return () => {
      if (this.family.hostConditions.get(node) === registration)
        this.family.hostConditions.delete(node)
    }
  }

  /** Called by a host's measurement subscription, without rerendering React.
   * During ref attachment the attachment owner can already be the new committed
   * candidate, before the provider's layout effect publishes family.current. */
  refreshHostConditions(part: string, node: object): void {
    const registration = this.family.hostConditions.get(node)
    if (!registration || registration.part !== part) return
    const owner = this.eventOwner(node)
    setStyles(
      node,
      owner.styleForHostConditions(part, node, registration.readSizes()),
      this.family.partOwner(part),
    )
  }

  onHostDetach(node: AnyValue, cleanup: () => void) {
    let owners = HOST_CLEANUPS.get(node)
    if (!owners) {
      owners = new WeakMap()
      HOST_CLEANUPS.set(node, owners)
    }
    let callbacks = owners.get(this.family)
    if (!callbacks) {
      callbacks = new Set()
      owners.set(this.family, callbacks)
    }
    callbacks.add(cleanup)
    return () => {
      callbacks.delete(cleanup)
    }
  }

  /**
   * The real elements of this stylesheet, each with its declared `$$type`.
   *
   * A binding (useBind/bind) needs both the element list and the primitive each
   * element selects. The list is exactly the matcher's `elementSet` minus the
   * cross-element target keys it also carries (`source:state`, `[attr]`), and
   * `$$type` rides on the merged rule the constructor stored in `this.rules`.
   */
  elementDescriptors(): Array<{ key: string; type?: ElementType }> {
    const out: Array<{ key: string; type?: ElementType }> = []
    for (const key of this.matcher.elementSet) {
      if (key.includes(':') || key[0] === '[') continue
      out.push({ key, type: this.elementKind(key) })
    }
    return out
  }

  /** A single host must not allocate/scan every part descriptor on each render. */
  elementKind(key: ElementKey): ElementType | undefined {
    const rule = this.rules[key] as
      | { $kind?: ElementType; $$type?: ElementType }
      | undefined
    return rule?.$kind ?? rule?.$$type
  }

  /**
   * The container NAME this element declares itself the root of, if any — the
   * resting `container` declaration, read raw (a container is a structural
   * fact, so it never varies by variant). The binding uses it to attach
   * measurement and provide sizes to descendants in runtime mode.
   */
  containerName(elementKey: ElementKey): string | undefined {
    const decl = (
      this.rules as Record<string, { container?: unknown } | undefined>
    )[elementKey]?.container
    return typeof decl === 'string' ? decl : undefined
  }

  /** The container sizes last fed to conditionState — see applyState. */
  private lastContainerSizes: ContainerSizes | null = null

  /**
   * Condition mods for the given measured ancestor sizes (px per container
   * name), or null when this sheet holds no condition the runtime must
   * evaluate here. In css mode the matcher flattens `'@…'` keys away, so this
   * self-gates to runtime mode. Pure simple breakpoint atoms (`'@md'`) are
   * skipped — sharedMedia owns those mods and the two channels must never
   * fight over one key. Everything else (container atoms, and any algebraic
   * expression) evaluates through utils/conditions.ts: an unmeasured
   * container acts as width 0 — the mobile-first base styles.
   */
  conditionState(
    sizes: ContainerSizes,
    remember = true,
  ): Record<string, boolean> | null {
    const out = evaluateControllerConditions(
      this.controllerPlan,
      this.ref.system,
      this.modsState,
      sizes,
      (this.config as { getDirection?: () => 'ltr' | 'rtl' }).getDirection?.(),
    )
    if (out && remember) this.lastContainerSizes = sizes
    return out
  }

  /**
   * The context markers `part` provides under the current variants, in
   * order, the last per context winning (`['card', 'prose=faq']`). A native
   * host provides them to its subtree; web writes them as marker classes.
   */
  contextMarkers(part: string): readonly string[] {
    const plan = compileRules(this.ref, this.rules, 'native')
    let markers: Map<string, string> | undefined
    for (const extension of plan.extensions) {
      if (extension.token !== '$$context' || extension.origin.part !== part)
        continue
      if (
        evaluatePredicate(extension.predicate, this.modsState, 'native') !==
        TRUE
      )
        continue
      markers ??= new Map()
      for (const marker of [extension.value].flat() as string[])
        markers.set(marker.split('=')[0]!, marker)
    }
    return markers ? [...markers.values()] : EMPTY_CONTAINER_NAMES
  }

  /** Whether every enclosing provider of the context answers, not only the
   * nearest (system/contexts.ts). */
  contextAnswersAny(name: string): boolean {
    return answersAny(
      (this.ref.system as { contexts?: Contexts }).contexts,
      name,
    )
  }

  /**
   * Sets this sheet's `'@within …'` facts from those an ancestor provides
   * (`{ '@within prose=faq': true }`), rematching when one changed. Returns
   * whether the sheet reads any.
   */
  applyWithin(facts: Readonly<Record<string, boolean>>): boolean {
    let reads = false
    let changed = false
    for (const key of this.controllerPlan.keys) {
      if (!isWithinKey(key)) continue
      reads = true
      const value = facts[key] === true
      if (this.modsState[key] !== value) {
        this.modsState[key] = value
        changed = true
      }
    }
    if (changed) this.matchStyles()
    return reads
  }

  containerDependencies(part?: string): readonly string[] {
    return part === undefined
      ? this.controllerPlan.containerNames
      : (this.controllerPlan.partContainers[part] ?? EMPTY_CONTAINER_NAMES)
  }

  matchStyles() {
    this.modsStylePrev = this.modsStyle
    this.modsStyle = this.matcher.match(this.modsState)

    if (this.config.debug) {
      console.log('[toned:debug] matchStyles', {
        modsState: this.modsState,
        modsStyle: this.modsStyle,
      })
    }
  }

  /** What a part's style follows that Toned writes to its mounted host, not
   * through a React render: an interaction, a media or container condition, a
   * relation or a semantic state. Undefined when its variants alone decide it. */
  hostDrivenFact(part: ElementKey): string | undefined {
    const pseudo = Object.keys(this.matcher.interactions[part] ?? {})[0]
    if (pseudo !== undefined) return pseudo
    return this.matcher
      .factsForPart(part)
      .find(
        (fact) =>
          fact.startsWith('@') ||
          fact.includes(':') ||
          fact.startsWith('relation'),
      )
  }

  getCurrentStyle(key: ElementKey, sizes?: ContainerSizes) {
    if (sizes === undefined) return this.applyTokens(this.modsStyle[key], key)
    const facts = { ...this.modsState, ...this.conditionState(sizes, false) }
    return this.applyTokens(this.matcher.match(facts)[key], key, facts)
  }

  /** Shared across controllers when every output input is immutable; otherwise
   * private to this controller, whose token snapshot cannot change. */
  private tokenOutputs?: OutputScope

  applyTokens(
    value: ElementStyle,
    part?: string,
    facts = this.modsState,
  ): AnyValue {
    const declaration = value ?? EMPTY_DECLARATION
    // Public imperative callers may ask for arbitrary names. Keep the strong
    // part index bounded to this plan; declaration keys below remain weak.
    if (part !== undefined && !this.matcher.elementSet.has(part))
      return snapshotOutput(this.resolveTokens(declaration, part, facts))
    // Entries are frozen outputs keyed by immutable matcher declarations;
    // sharing them does not publish candidate facts or host ownership.
    this.tokenOutputs ??=
      sharedOutputScope(this.rules, this.ref, this.tokens, this.config) ??
      new WeakMap()
    let outputs = this.tokenOutputs.get(declaration)
    if (!outputs) {
      outputs = new Map()
      this.tokenOutputs.set(declaration, outputs)
    }
    if (outputs.has(part)) return outputs.get(part)
    const output = snapshotOutput(this.resolveTokens(declaration, part, facts))
    outputs.set(part, output)
    return output
  }

  private compiledPart(props: ResolvedProps): ResolvedProps {
    return this.config.compilePart ? this.config.compilePart(props) : props
  }

  private resolveTokens(
    value: ElementStyle,
    part?: string,
    facts = this.modsState,
  ): AnyValue {
    const backend = this.config.backend
    if (backend?.resolvePlan && part) {
      const plan = compileRules(this.ref, this.rules, backend.platform)
      const selected = resolvePlan(plan, this.ref, this.tokens, facts, {
        preserveConditions: backend.browserConditions,
        part,
      })
      return backend.resolvePlan(selected[part] ?? [], {
        system: this.ref,
        part,
      })
    }
    const portable =
      this.config.platform === 'native' ||
      (backend && backend.id !== 'css-vars')
    const output: AnyValue = part
      ? portable
        ? foldOperations(
            resolvePlan(
              compileRules(this.ref, this.rules, this.config.platform ?? 'web'),
              this.ref,
              this.tokens,
              facts,
              { part },
            )[part] ?? [],
          )
        : this.compiledPart(
            resolveCssPlan(
              compileRules(this.ref, this.rules, 'web'),
              this.ref,
              this.tokens,
              facts,
              {
                part,
                useClassName: this.config.useClassName,
                mediaMode: this.config.mediaMode,
                pseudoMode: this.config.pseudoMode,
              },
            )[part] ?? { style: {} },
          )
      : portable
        ? resolveTokenStyle(
            this.ref,
            value ?? {},
            this.tokens,
            this.config.platform ?? 'web',
          )
        : this.ref.exec(
            {
              tokens: this.tokens,
              useClassName: this.config.useClassName,
              platform: this.config.platform,
            },
            value ?? {},
          )
    if (this.config.platform === 'native' && output.style) {
      output.style = { ...output.style }
      for (const variable in this.config.bridgeProps) {
        if (!(variable in output.style)) continue
        output[this.config.bridgeProps![variable]!] = output.style[variable]
        delete output.style[variable]
      }
      delete output.style.containerType
      delete output.style.containerName
      // The animation tokens' CSS fields lower to the animation the motion
      // player plays (system/animations.ts); native never receives them.
      const lowered = lowerNativeAnimation(
        output.style,
        (this.ref.config as { animations?: Record<string, AnimationInput> })
          ?.animations,
      )
      output.style = lowered.style
      const props = backend ? { ...output, ...backend.resolve(output) } : output
      return recordAnimation(props, lowered.animation)
    }
    return backend ? { ...output, ...backend.resolve(output) } : output
  }

  // --- per-element interaction state -------------------------------------
  // `_activeEls[`${elementKey}${pseudo}`]` is the single source of truth for
  // which mounted elements are in each pseudo-state. The shared boolean
  // `modsState[`${elementKey}${pseudo}`]` only records "any element active" (for
  // single-instance and cross-element rules) — never read it to answer "is
  // *this* element active?"; use these helpers instead.

  private stateKey(elementKey: ElementKey, pseudo: string): string {
    return `${elementKey}${pseudo}`
  }

  // Mark or clear an element's membership in a pseudo-state.
  setElementActive(
    elementKey: ElementKey,
    pseudo: string,
    el: AnyValue,
    on: boolean,
  ) {
    const key = this.stateKey(elementKey, pseudo)
    let set = this._activeEls[key]
    if (!set) {
      set = new Set()
      this._activeEls[key] = set
    }
    if (on) set.add(el)
    else set.delete(el)
    this.family.relations.setState(el, pseudo.replace(/^:/, ''), on)
  }

  // Are ANY mounted elements for this key in the pseudo-state? Drives the shared
  // global mod written to modsState.
  anyElementActive(elementKey: ElementKey, pseudo: string): boolean {
    return (this._activeEls[this.stateKey(elementKey, pseudo)]?.size ?? 0) > 0
  }

  // The interaction pseudo-states this element is currently in, in canonical
  // order (empty means "resting").
  private activePseudos(elementKey: ElementKey, el: AnyValue): string[] {
    const active: string[] = []
    for (const pseudo of this.trackedPseudos(elementKey)) {
      if (this._activeEls[this.stateKey(elementKey, pseudo)]?.has(el))
        active.push(pseudo)
    }
    return active
  }

  // Stable grouping key for a set of active pseudos. Joined with a separator so
  // it stays unambiguous even if a future pseudo name is a prefix of another
  // (e.g. ':focus' vs ':focus-visible').
  private pseudoSignature(activePseudos: string[]): string {
    return activePseudos.join(PSEUDO_SIGNATURE_SEPARATOR)
  }

  // Resolve an element's style for exactly `activePseudos`.
  private styleForPseudos(
    elementKey: ElementKey,
    activePseudos: string[],
    sizes?: ContainerSizes,
  ): AnyValue {
    const facts = {
      ...this.modsState,
      ...(sizes === undefined ? {} : this.conditionState(sizes, false)),
    }
    for (const pseudo of this.trackedPseudos(elementKey))
      facts[this.stateKey(elementKey, pseudo)] = activePseudos.includes(pseudo)
    return this.applyTokens(
      this.matcher.match(facts)[elementKey],
      elementKey,
      facts,
    )
  }

  // The "resting" style is the element resolved with all of its own interaction
  // pseudo-states forced off. The web binding spreads this declaratively so a
  // sibling's live hover/active/focus (tracked in the shared global modsState)
  // can never leak across instances when React re-applies props on re-render.
  getRestingStyle(elementKey: ElementKey, sizes?: ContainerSizes): AnyValue {
    return this.styleForPseudos(elementKey, [], sizes)
  }

  private styleForHostConditions(
    elementKey: ElementKey,
    node: object,
    sizes: ContainerSizes,
  ): AnyValue {
    const targets = this.refs[elementKey]
    if (
      !this.matcher.interactions[elementKey] &&
      targets instanceof Set &&
      targets.size > 1
    ) {
      // Preserve the existing rule for ambiguous cross-part interactions on
      // repeated non-interactive targets, while keeping each host's geometry.
      const facts = {
        ...this.restingModsState(),
        ...this.conditionState(sizes, false),
      }
      const style = this.applyTokens(
        this.matcher.match(facts)[elementKey],
        elementKey,
        facts,
      )
      this.warnCrossElementMultiInstance(elementKey, style, sizes)
      return style
    }
    return this.styleForPseudos(
      elementKey,
      this.activePseudos(elementKey, node),
      sizes,
    )
  }

  // Re-apply a single element's own interaction state imperatively. Called from
  // the web ref callback after each commit: React re-applies the pseudo-free
  // resting style to every element, so an element that is genuinely hovered/
  // active/focused needs its state restored here (and only that element).
  reapplyInteraction(elementKey: ElementKey, el: AnyValue) {
    const conditions = this.family.hostConditions.get(el)
    if (conditions?.part === elementKey) {
      setStyles(
        el,
        this.styleForHostConditions(elementKey, el, conditions.readSizes()),
        this.family.partOwner(elementKey),
      )
      return
    }
    const active = this.activePseudos(elementKey, el)
    if (active.length === 0) return
    setStyles(
      el,
      this.styleForPseudos(elementKey, active),
      this.family.partOwner(elementKey),
    )
  }

  // Remove a single unmounted element from refs and from every interaction set.
  // O(1). Called lazily from applyElementStyles when a detached node is seen, so
  // there's no O(n) scan on every React ref detach.
  private pruneEl(elementKey: ElementKey, el: AnyValue) {
    const ref = this.refs[elementKey]
    if (ref instanceof Set) ref.delete(el)
    this.family.hostConditions.delete(el)
    for (const pseudo of this.trackedPseudos(elementKey)) {
      this._activeEls[`${elementKey}${pseudo}`]?.delete(el)
    }
  }

  // A copy of modsState with every element's interaction pseudo mods forced
  // off. Used to resolve non-interactive elements in multi-instance mode so a
  // sibling's live hover/active/focus can never leak across instances.
  private restingModsState(): ModState {
    const elMods = { ...this.modsState }
    for (const triggerKey in this.matcher.interactions) {
      for (const pseudo of this.trackedPseudos(triggerKey)) {
        elMods[this.stateKey(triggerKey, pseudo)] = false
      }
    }
    return elMods
  }

  // Dev-only, once per key: warn when a shared element genuinely varies with
  // another element's interaction (its live style differs from resting) while
  // rendered multi-instance — i.e. the cross-element effect is being suppressed
  // to avoid leaking across instances.
  private warnCrossElementMultiInstance(
    elementKey: ElementKey,
    restingStyle: AnyValue,
    sizes?: ContainerSizes,
  ) {
    if (IS_PRODUCTION || this._warnedCrossElement?.has(elementKey)) return
    const liveStyle = this.getCurrentStyle(elementKey, sizes)
    if (JSON.stringify(liveStyle) === JSON.stringify(restingStyle)) return
    this._warnedCrossElement ??= new Set()
    this._warnedCrossElement.add(elementKey)
    console.warn(
      `[toned] Cross-element interaction targeting "${elementKey}" is not ` +
        'isolated across multiple instances of a shared stylesheet, so it is ' +
        'rendered in its resting state. Use one stylesheet instance per ' +
        'element group to get per-instance cross-element hover/active/focus.',
    )
  }

  applyElementStyles(context?: ApplyContext, parts = this.matcher.elementSet) {
    const hasHostConditions = (this._family?.hostConditions.size ?? 0) > 0
    for (const elementKey of parts) {
      const ref = this.refs[elementKey]
      // Web stores every mounted element for a key in a Set (O(1) add/has/delete);
      // native assigns a single element. `size > 1` is the multi-instance case.
      const isSet = ref instanceof Set
      const isMultiInstance = isSet && ref.size > 1
      const isSelfTarget = context?.triggerKey === elementKey
      const isInteractive = !!this.matcher.interactions[elementKey]

      // A shared matched rule cannot tell us whether a host's local container
      // crossed a threshold. Resolve registered hosts before the shared skip;
      // the matcher/token caches and final writer still avoid redundant work.
      if (hasHostConditions && isSet) {
        for (const el of ref) {
          const conditions = this.family.hostConditions.get(el)
          if (conditions?.part !== elementKey) continue
          if (!this.host.connected(el)) {
            this.pruneEl(elementKey, el)
            continue
          }
          setStyles(
            el,
            this.styleForHostConditions(elementKey, el, conditions.readSizes()),
            this.family.partOwner(elementKey),
          )
        }
      }

      // For multi-instance self-targets, bypass isEqual (element-level state differs)
      if (!(isMultiInstance && isSelfTarget)) {
        if (
          this.matcher.isEqual(elementKey, this.modsStylePrev, this.modsStyle)
        ) {
          continue
        }
      }

      if (isSet) {
        if (isInteractive) {
          // Resolve each element from its OWN hover/active/focus signature whenever
          // the element is interactive — even on a contextless update (media/
          // variant) — so the shared global modsState (which can only represent one
          // element's interaction, and may be stale after an unmount) can never leak
          // a sibling's live state onto other instances. Group by signature to reuse
          // match() results; prune disconnected nodes in-place as we iterate (Set
          // delete during for..of is safe).
          const styleBySignature = new Map<string, AnyValue>()
          for (const el of ref) {
            if (
              hasHostConditions &&
              this.family.hostConditions.get(el)?.part === elementKey
            )
              continue
            if (!this.host.connected(el)) {
              this.pruneEl(elementKey, el)
              continue
            }
            const active = this.activePseudos(elementKey, el)
            const signature = this.pseudoSignature(active)
            if (!styleBySignature.has(signature)) {
              styleBySignature.set(
                signature,
                this.styleForPseudos(elementKey, active),
              )
            }
            setStyles(
              el,
              styleBySignature.get(signature),
              this.family.partOwner(elementKey),
            )
          }
        } else if (isMultiInstance) {
          // A non-interactive element shared across instances may still be a
          // cross-element *target* (e.g. `container:hover → { label }`).
          // Resolving it from the shared global state would paint EVERY instance
          // whenever ANY sibling's trigger is active. Resolve from the resting
          // (pseudo-free) state instead: the cross-element effect is suppressed
          // for multi-instance, but never leaks. Single instances keep the live
          // cross-element behavior in the branch below.
          const restingStyle = this.applyTokens(
            this.matcher.match(this.restingModsState())[elementKey],
            elementKey,
            this.restingModsState(),
          )
          this.warnCrossElementMultiInstance(elementKey, restingStyle)
          for (const el of ref) {
            if (
              hasHostConditions &&
              this.family.hostConditions.get(el)?.part === elementKey
            )
              continue
            if (!this.host.connected(el)) {
              this.pruneEl(elementKey, el)
              continue
            }
            setStyles(el, restingStyle, this.family.partOwner(elementKey))
          }
        } else {
          // Single shared instance: full cross-element behavior is safe.
          const style = this.getCurrentStyle(elementKey)
          for (const el of ref) {
            if (
              hasHostConditions &&
              this.family.hostConditions.get(el)?.part === elementKey
            )
              continue
            if (!this.host.connected(el)) {
              this.pruneEl(elementKey, el)
              continue
            }
            setStyles(el, style, this.family.partOwner(elementKey))
          }
        }
      } else if (ref) {
        // A single ref (native): apply its current style directly.
        setStyles(
          ref,
          this.getCurrentStyle(elementKey),
          this.family.partOwner(elementKey),
        )
      }
    }
  }

  applyState(modsState: ModState, context?: ApplyContext) {
    if (this.config.debug) {
      console.log('[toned:debug] applyState', {
        prevState: { ...this.modsState },
        newState: modsState,
      })
    }

    const changed = new Set<string>()
    const assign = (values: ModState) => {
      for (const key in values) {
        if (!Object.is(this.modsState[key], values[key])) changed.add(key)
        this.modsState[key] = values[key]
      }
    }
    assign(modsState)

    // A media change (the sharedMedia sub calls straight in here) must also
    // refresh any ALGEBRAIC condition mods that reference breakpoint atoms —
    // they were computed against the previous media state. Recompute from the
    // last measured sizes; conditionState never calls back into applyState.
    if (this.lastContainerSizes) {
      const conditions = this.conditionState(this.lastContainerSizes)
      if (conditions) assign(conditions)
    }

    if (changed.size) this.matchStyles()
    else this.modsStylePrev = this.modsStyle
    const parts = this.matcher.partsForFacts(changed)
    // Two repeated hosts can exchange local interaction while the aggregate
    // boolean remains true. The originating part still requires reconciliation.
    if (context?.triggerKey) parts.add(context.triggerKey)
    this.applyElementStyles(context, parts)
  }

  setOn = (
    elementKey: ElementKey,
    pseudo: ':hover' | ':focus' | ':active',
    onIn: string,
    onOut: string,
  ) => {
    return {
      [onIn]: () => {
        this.applyState({
          [`${elementKey}${pseudo}`]: true,
        })
      },

      [onOut]: () => {
        this.applyState({
          [`${elementKey}${pseudo}`]: false,
        })
      },
    }
  }
}

/**
 * A frozen copy of a resolved output. The animation a native output plays is
 * kept beside the output rather than in it, so the copy carries it over.
 */
function snapshotOutput(output: AnyValue): AnyValue {
  const animation =
    output && typeof output === 'object' ? animationOf(output) : undefined
  const snapshot = immutableSnapshot(output)
  return animation ? recordAnimation(snapshot, animation) : snapshot
}
