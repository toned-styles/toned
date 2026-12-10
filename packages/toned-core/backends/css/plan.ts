import {
  type CompiledPlan,
  type DeclarationOperation,
  type Facts,
  type Predicate,
  type ResolvedOperation,
  resolvePlan,
} from '../../core/plan.ts'
import { evaluatePredicate, FALSE } from '../../core/predicates.ts'
import {
  hostPart,
  type PseudoElement,
  PSEUDO_ELEMENTS,
  pseudoElementFields,
  pseudoElementSpec,
  pseudoKeywordMarker,
  pseudoMarker,
  pseudoParameter,
  pseudoPart,
  splitPseudoPart,
} from '../../core/pseudo-elements.ts'
import { resolveAlphaChannels } from '../../core/resolve.ts'
import { separateShorthands } from '../../core/shorthands.ts'
import { markerClasses, withinVariable } from '../../system/contexts.ts'
import { namespaceOutput } from '../../system/namespace.ts'
import {
  responsivePairs,
  undeclaredPairMessage,
} from '../../system/responsive.ts'
import type { TokenSystem, Tokens } from '../../types/index.ts'
import type { AnyDeclaration } from '../../types/system.ts'
import {
  alphaVarName,
  alphaWrappable,
  DEFAULT_ALPHA_STEPS,
  splitAlphaValue,
  withAlphaExpr,
} from '../../utils/alpha.ts'
import { atomSlug, lengthToPx } from '../../utils/conditions.ts'
import { isCssWideKeyword, serializeCssValue } from '../../utils/css-value.ts'
import { bridgeMarker, bridgeVarName, isPseudoBridge } from '../../utils/css.ts'
import { PSEUDO_CASCADE_ORDER } from '../../utils/pseudo.ts'
import { valueClassName } from '../../utils/value-class.ts'
import { warnOnce } from '../../utils/warn.ts'
import { compileWebRules, isWebRules } from '../../web/rules.ts'
import type { ResolvedProps } from '../index.ts'

const EXTENSIONS = [
  '$$context',
  '$grid',
  '$area',
  '$webRules',
  '$pseudoRules',
  '$pseudoElements',
  'className',
] as const
const extensionIndexes = new WeakMap<
  CompiledPlan,
  {
    sources: ReadonlySet<string>
    extensions: ReadonlyMap<string, readonly DeclarationOperation[]>
  }
>()
function extensionIndex(plan: CompiledPlan) {
  let index = extensionIndexes.get(plan)
  if (!index) {
    const sources = new Set<string>(plan.channelSources)
    const extensions = new Map<string, DeclarationOperation[]>()
    for (const operation of [...plan.operations, ...plan.extensions]) {
      if (operation.origin.legacyChannel)
        sources.add(operation.origin.legacyChannel.source)
    }
    for (const extension of plan.extensions) {
      const part = extension.origin.part
      const entries = extensions.get(part) ?? []
      entries.push(extension)
      extensions.set(part, entries)
    }
    index = { sources, extensions }
    extensionIndexes.set(plan, index)
  }
  return index
}

const unconditional = (predicate: Predicate) =>
  predicate.op === 'all' && predicate.operands.length === 0

/** Compatibility is an adapter policy, not a second declaration compiler. The
 * legacy root source grammar retains its nearest-source CSS channel. Explicit
 * relation queries continue to use host topology facts on every backend. */
function browserPredicate(operation: DeclarationOperation): Predicate {
  const channel = operation.origin.legacyChannel
  if (!channel) return operation.predicate
  const map = (predicate: Predicate): Predicate => {
    if (predicate.op === 'atom') {
      const fact = predicate.fact
      return fact.kind === 'state' &&
        fact.part.replace(/~$/, '') === channel.source &&
        fact.name === channel.state
        ? {
            op: 'atom',
            fact: {
              kind: 'state',
              part: hostPart(operation.origin.part),
              name: `${channel.scope === 'sibling' ? 'sib' : 'src'}-${channel.state}`,
            },
          }
        : predicate
    }
    return predicate.op === 'not'
      ? { op: 'not', operand: map(predicate.operand) }
      : { op: predicate.op, operands: predicate.operands.map(map) }
  }
  return map(operation.predicate)
}

/** Linear Boolean guard lowering over semantic facts. No selector keys are
 * decoded here: declaration spelling was consumed once by compilePlan. */
export function compileCssPredicateGuard(
  predicate: Predicate,
  part: string,
  prefix: string,
  parameters: Record<string, unknown>,
): string {
  let counter = 0
  const visit = (node: Predicate, negate = false): string => {
    if (node.op === 'not') return visit(node.operand, !negate)
    if (node.op === 'atom') {
      const fact = node.fact
      if (fact.kind === 'state' && fact.part === part) {
        const names = fact.name.split(':')
        if (names.length > 1)
          return visit(
            {
              op: 'all',
              operands: names.map((name) => ({
                op: 'atom',
                fact: { ...fact, name },
              })),
            },
            negate,
          )
        return `var(--toned_${fact.name}${negate ? '-not' : ''})`
      }
      if (fact.kind === 'context') {
        // A context toggle has no complement: no spelling negates it.
        if (negate)
          throw new Error(
            `Toned CSS: '@within ${fact.name}' cannot be negated; style the default outside the context and override it inside`,
          )
        return `var(${withinVariable(fact)})`
      }
      if (fact.kind === 'media' || fact.kind === 'container') {
        const slug = atomSlug(
          fact.kind === 'media'
            ? {
                container: null,
                step: fact.min === undefined ? fact.name : null,
                min: fact.min === undefined ? null : `${fact.min}px`,
                negated: false,
              }
            : {
                container: fact.name,
                step: fact.step ?? null,
                min: fact.min ?? null,
                negated: false,
              },
        )
        return `var(--${slug}${negate ? '-not' : ''})`
      }
      throw new Error(
        `Toned CSS: unresolved ${fact.kind} fact requires the host state registry`,
      )
    }
    const op = negate ? (node.op === 'all' ? 'any' : 'all') : node.op
    const operands = node.operands.map((child) => visit(child, negate))
    if (op === 'all' && operands.length === 1) return operands[0]!
    const name = `--toned-predicate-${prefix}-${counter++}`
    if (op === 'all') parameters[name] = operands.join(' ') || ' '
    else {
      parameters['--toned-predicate-false'] = 'initial'
      let fallback = 'var(--toned-predicate-false)'
      for (let index = operands.length - 1; index >= 0; index--) {
        const branch = `${name}-${index}`
        parameters[branch] = operands[index]
        fallback = `var(${branch}, ${fallback})`
      }
      parameters[name] = fallback
    }
    return `var(${name})`
  }
  return visit(predicate)
}

function atoms(
  predicate: Predicate,
): readonly Extract<Predicate, { op: 'atom' }>['fact'][] | undefined {
  if (predicate.op === 'atom') return [predicate.fact]
  if (predicate.op !== 'all') return undefined
  const children = predicate.operands.map(atoms)
  return children.some((child) => !child)
    ? undefined
    : (children.flat() as Extract<Predicate, { op: 'atom' }>['fact'][])
}

type LegacyLadder = {
  readonly states: ReadonlyMap<string, number>
  readonly containers: ReadonlyMap<string, number>
}
const legacyLadders = new WeakMap<object, LegacyLadder>()

/** The fixed state and container positions of a frozen system configuration,
 * derived once. A mutable configuration is read afresh on every call. */
function legacyLadder(config: TokenSystem<AnyDeclaration>['system']) {
  const cached = legacyLadders.get(config)
  if (cached) return cached
  const states = Object.keys(config.states ?? {})
  const order = [
    ...states.map((name) => `:sib-${name}`),
    ...states.map((name) => `:src-${name}`),
    ...PSEUDO_CASCADE_ORDER,
    ...states.map((name) => `:${name}`),
  ]
  const index = (names: readonly string[]) => {
    const positions = new Map<string, number>()
    names.forEach((name, position) => {
      if (!positions.has(name)) positions.set(name, position)
    })
    return positions
  }
  const ladder: LegacyLadder = {
    states: index(order),
    containers: index(Object.keys(config.containers ?? {})),
  }
  if (Object.isFrozen(config)) legacyLadders.set(config, ladder)
  return ladder
}

/** Unnamespaced (legacy) systems deliberately retain a fixed media/state
 * ladder inside each layer. New descriptors use source order on every backend.
 * Base raw styles outrank token classes, matching inline-declaration precedence.
 * Compound query boundaries always retain occurrence order, including legacy. */
function legacyOrder(
  operations: readonly ResolvedOperation[],
  system: TokenSystem<AnyDeclaration>,
  rawStyleLast = false,
): ResolvedOperation[] {
  const config = system.system
  const ladder = legacyLadder(config)
  const rank = (operation: ResolvedOperation): number[] => {
    if (unconditional(operation.predicate))
      return [0, rawStyleLast && operation.origin.token === 'style' ? 1 : 0]
    const facts = atoms(operation.predicate)
    if (facts?.length && facts.every((fact) => fact.kind === 'state')) {
      const names = facts.map((fact) =>
        fact.kind === 'state' ? fact.name : '',
      )
      return [
        3,
        operation.origin.token === 'style' ? 1 : 0,
        names.length > 1 ? 1 : 0,
        names.length > 1
          ? names.length
          : (ladder.states.get(`:${names[0]}`) ?? -1),
      ]
    }
    const fact = facts?.length === 1 ? facts[0] : undefined
    if (fact?.kind === 'media')
      return [
        1,
        0,
        lengthToPx(
          fact.min ?? config.breakpoints?.__breakpoints[fact.name] ?? 0,
        ),
      ]
    if (fact?.kind === 'container')
      return [
        1,
        1,
        ladder.containers.get(fact.name) ?? -1,
        lengthToPx(
          fact.step
            ? (config.containers?.[fact.name]?.[fact.step] ?? 0)
            : (fact.min ?? 0),
          config.base ?? 4,
        ),
      ]
    return [2]
  }
  const output: ResolvedOperation[] = []
  let segment: ResolvedOperation[] = []
  const flush = () => {
    if (segment.length < 2) {
      output.push(...segment)
      segment = []
      return
    }
    // Rank each operation once rather than twice per comparison.
    const ranked = segment.map((operation) => ({
      operation,
      rank: rank(operation),
    }))
    ranked.sort((left, right) => {
      const a = left.rank,
        b = right.rank
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const difference = (a[i] ?? 0) - (b[i] ?? 0)
        if (difference) return difference
      }
      return left.operation.origin.order - right.operation.origin.order
    })
    for (const entry of ranked) output.push(entry.operation)
    segment = []
  }
  for (const operation of operations) {
    if (operation.origin.query) {
      flush()
      output.push(operation)
      continue
    }
    if (segment.length && segment[0]!.origin.layer !== operation.origin.layer)
      flush()
    segment.push(operation)
  }
  flush()
  return output
}

/** Remove only generated rule/Boolean slots unreachable from final output.
 * Alpha parameters are consumed by atomic classes, and authored custom properties
 * are roots even if their spelling overlaps the generated namespace. */
function pruneParameters(
  style: Record<string, unknown>,
  parameters: Record<string, unknown>,
  authored: ReadonlyMap<string, unknown>,
): void {
  const candidates = Object.keys(parameters).filter(
    (name) =>
      (name.startsWith('--toned-rule-') ||
        name.startsWith('--toned-predicate-')) &&
      !authored.has(name),
  )
  if (!candidates.length) return
  const owned = new Set(candidates)
  const reachable = new Set<string>()
  const pending: string[] = []
  const visit = (value: unknown) => {
    if (typeof value !== 'string') return
    for (const match of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
      const name = match[1]!
      if (owned.has(name) && !reachable.has(name)) {
        reachable.add(name)
        pending.push(name)
      }
    }
  }
  for (const [field, value] of Object.entries(style))
    if (!owned.has(field)) visit(value)
  for (let index = 0; index < pending.length; index++)
    visit(style[pending[index]!])
  for (const name of candidates) if (!reachable.has(name)) delete style[name]
}

/** Lower the shared, already-resolved field stream to legacy atomic classes and
 * bounded custom-property chains. Token resolvers are never invoked by lowering. */
function lowerCssOperations(
  input: readonly ResolvedOperation[],
  system: TokenSystem<AnyDeclaration>,
  part: string,
  useClassName = true,
  namespace = true,
): ResolvedProps {
  // A shorthand and a longhand of it in one part are two inline
  // declarations; split the shorthand so a condition cannot revert the other
  // (core/shorthands.ts).
  const operations = separateShorthands(
    system.id ? input : legacyOrder(input, system, useClassName),
    part,
    (operation) => unconditional(operation.predicate),
  )
  const config = system.system
  const parameters: Record<string, unknown> = {}
  const classes = new Set<string>(['_'])
  const fields = new Map<
    string,
    { value: unknown; atomic: boolean; owner: string }
  >()
  const owners = new Map<string, Set<string>>()
  const groups = new Map<string, ResolvedOperation[]>()
  for (const operation of operations) {
    const group = groups.get(operation.origin.id) ?? []
    group.push(operation)
    groups.set(operation.origin.id, group)
    const set = owners.get(operation.field) ?? new Set<string>()
    set.add(operation.origin.token)
    owners.set(operation.field, set)
  }
  const lastStatic = new Map<string, string>()
  for (const operation of operations)
    if (unconditional(operation.predicate))
      lastStatic.set(operation.origin.token, operation.origin.id)
  const responsive = new Set<string>()
  if (!system.id) {
    for (const [token, declared] of responsivePairs(config)) {
      const conditional = operations.filter(
        (operation) =>
          operation.origin.token === token &&
          !unconditional(operation.predicate),
      )
      const named = (operation: ResolvedOperation) =>
        operation.predicate.op === 'atom' &&
        operation.predicate.fact.kind === 'media' &&
        operation.predicate.fact.min === undefined
          ? operation.predicate.fact.name
          : undefined
      // A declared pair is the only condition a token's atoms exist for; one
      // written directly under another is refused in every mode, so a sheet
      // that resolves in a test also resolves in the browser.
      if (declared)
        for (const operation of conditional) {
          const name = named(operation)
          if (name !== undefined && !declared.has(name))
            throw new Error(undeclaredPairMessage(part, token, name, declared))
        }
      if (
        useClassName &&
        conditional.length &&
        conditional.every(
          (operation) =>
            named(operation) !== undefined &&
            config[token]?.values?.includes(operation.tokenValue),
        )
      )
        responsive.add(token)
    }
  }
  const atomicGroups = new Set<string>()
  for (const [id, group] of groups) {
    const operation = group[0]!
    const token = operation.origin.token
    const tokenConfig = config[token]
    if (!useClassName || !tokenConfig?.values) continue
    if (
      responsive.has(token) &&
      operation.predicate.op === 'atom' &&
      operation.predicate.fact.kind === 'media'
    ) {
      classes.add(
        `@${operation.predicate.fact.name}:${token}_${valueClassName(operation.tokenValue)}`,
      )
      atomicGroups.add(id)
    } else if (
      unconditional(operation.predicate) &&
      lastStatic.get(token) === id
    ) {
      const alpha = tokenConfig.alphaChannel
        ? splitAlphaValue(operation.tokenValue)
        : null
      const value = alpha?.base ?? operation.tokenValue
      if (!tokenConfig.values.includes(value)) continue
      classes.add(`${token}_${valueClassName(value)}`)
      atomicGroups.add(id)
      if (alpha) {
        if (
          (tokenConfig.alphaSteps ?? DEFAULT_ALPHA_STEPS).includes(alpha.alpha)
        )
          classes.add(`${token}$${alpha.alpha}`)
        else
          for (const field of resolveAlphaChannels(tokenConfig.alphaChannel, {
            ...config.layoutContext,
            canonicalFields: !!system.id,
          }))
            parameters[alphaVarName(field)] = String(alpha.alpha / 100)
      }
    }
  }
  // Both paint in the form the class paints, so they serialize alike. The
  // resting value reads the wash parameter its class sets; a condition's
  // colour carries its own alpha (an alpha value resolves to its own scaled
  // form, an opaque one to 1), so a washed rest never dims it.
  const chainValue = (operation: ResolvedOperation): unknown => {
    const tokenConfig = config[operation.origin.token]
    return tokenConfig?.alphaChannel &&
      resolveAlphaChannels(tokenConfig.alphaChannel, {
        ...config.layoutContext,
        canonicalFields: !!system.id,
      }).includes(operation.field) &&
      alphaWrappable(operation.value) &&
      !String(operation.value).startsWith('rgb(from ')
      ? withAlphaExpr(
          String(operation.value),
          unconditional(operation.predicate)
            ? `var(${alphaVarName(operation.field)}, 1)`
            : '1',
        )
      : operation.value
  }
  const priorOperations = new Map<string, ResolvedOperation>()
  for (const operation of operations) {
    if (operation.value == null) continue
    const previous = fields.get(operation.field)
    if (unconditional(operation.predicate)) {
      fields.set(operation.field, {
        value: operation.value,
        atomic: atomicGroups.has(operation.origin.id),
        owner: operation.origin.token,
      })
    } else if (
      responsive.has(operation.origin.token) &&
      atomicGroups.has(operation.origin.id)
    ) {
      // These finite responsive values are already owned by generated CSS.
      continue
    } else {
      if (isCssWideKeyword(operation.value))
        throw new Error(
          `Toned: part '${part}' sets ${operation.field}: '${String(operation.value)}' under a condition. A condition compiles to a custom-property chain, and a CSS-wide keyword reaching a property through a custom property computes as 'unset'. Set the value it should take (a token, 'transparent', 'currentcolor'), or write a selector rule: $webRules: webRules({ '&:hover': { ${operation.field}: '${String(operation.value)}' } }).`,
        )
      const prefix = String(operation.origin.order)
      const parameter = `--toned-rule-${prefix}-${operation.field.replace(/[^a-zA-Z0-9-]/g, '-')}`
      parameters[parameter] =
        `${compileCssPredicateGuard(operation.predicate, part, prefix, parameters)} ${serializeCssValue(operation.field, chainValue(operation))}`
      const prior = priorOperations.get(operation.field)
      const fallback = previous
        ? serializeCssValue(
            operation.field,
            previous.atomic && prior ? chainValue(prior) : previous.value,
          )
        : !system.id &&
            !operation.origin.query &&
            atoms(operation.predicate)?.every((fact) => fact.kind === 'state')
          ? undefined
          : 'revert-layer'
      fields.set(operation.field, {
        value:
          fallback === undefined
            ? `var(${parameter})`
            : `var(${parameter}, ${fallback})`,
        atomic: false,
        owner: operation.origin.token,
      })
    }
    priorOperations.set(operation.field, operation)
  }
  const style: Record<string, unknown> = { ...parameters }
  for (const [field, result] of fields)
    if (!result.atomic || owners.get(field)!.size > 1)
      style[field] = result.value
  pruneParameters(style, parameters, fields)
  const output = { className: [...classes].join(' '), style }
  return namespace && system.id
    ? namespaceOutput(output, system.id, {
        externalCssVariables: system.system.externalCssVariables,
      })
    : output
}

/** The warning for a dropped condition: which one, and what is declared. */
function undeclaredConditionMessage(
  fact: { kind: string; name?: string; step?: string },
  declared: {
    breakpoints?: { __breakpoints: Record<string, unknown> }
    containers?: Record<string, Record<string, unknown>>
  },
): string {
  const list = (names: string[]) =>
    names.length ? names.map((name) => `'@${name}'`).join(', ') : 'none'
  const media = list(Object.keys(declared.breakpoints?.__breakpoints ?? {}))
  const containers = list(
    Object.entries(declared.containers ?? {}).flatMap(([name, steps]) =>
      Object.keys(steps).map((step) => `${name}/${step}`),
    ),
  )
  const written =
    fact.kind === 'container' && fact.step !== undefined
      ? `${fact.name}/${fact.step}`
      : fact.name
  return `undeclared ${fact.kind} condition '@${written}' is dropped; declared media: ${media}; declared containers: ${containers}`
}

/** Entry shared by pure SSR and mounted CSS hosts. All selection and token
 * evaluation is the same plan pipeline used by native and Tailwind adapters. */
export function resolveCssPlan(
  plan: CompiledPlan,
  system: TokenSystem<AnyDeclaration>,
  tokens: Tokens,
  facts: Facts = {},
  options: {
    part?: string
    useClassName?: boolean
    namespace?: boolean
    mediaMode?: 'css' | 'runtime' | false
    pseudoMode?: 'css' | 'runtime' | false
  } = {},
): Record<string, ResolvedProps> {
  const mediaCss = (options.mediaMode ?? 'css') === 'css'
  const pseudoCss = (options.pseudoMode ?? 'css') === 'css'
  const selectPredicate = (operation: DeclarationOperation): Predicate => {
    let invalid = false
    const specialize = (predicate: Predicate): Predicate => {
      if (predicate.op === 'atom') {
        const fact = predicate.fact
        const kind = fact.kind
        const known =
          kind === 'media'
            ? (fact as { min?: number }).min !== undefined ||
              Object.hasOwn(
                system.system.breakpoints?.__breakpoints ?? {},
                fact.name,
              )
            : kind !== 'container' ||
              (Object.hasOwn(system.system.containers ?? {}, fact.name) &&
                (fact.step === undefined ||
                  Object.hasOwn(
                    system.system.containers[fact.name],
                    fact.step,
                  )))
        if (!known && mediaCss) {
          invalid = true
          warnOnce(
            `condition:${JSON.stringify(fact)}`,
            undeclaredConditionMessage(fact, system.system),
          )
          return FALSE
        }
        if (
          (kind === 'state' && !pseudoCss) ||
          ((kind === 'media' || kind === 'container') && !mediaCss)
        )
          return evaluatePredicate(predicate, facts, 'web')
        return predicate
      }
      return predicate.op === 'not'
        ? { op: 'not', operand: specialize(predicate.operand) }
        : { op: predicate.op, operands: predicate.operands.map(specialize) }
    }
    const selected = specialize(
      pseudoCss ? browserPredicate(operation) : operation.predicate,
    )
    return invalid ? FALSE : selected
  }
  const resolve = (part: string | undefined) =>
    resolvePlan(plan, system, tokens, facts, {
      preserveConditions: true,
      part,
      extensions: EXTENSIONS,
      predicate: selectPredicate,
    })
  // One part's resolution includes its pseudo elements, which fold into it.
  const selected: Readonly<Record<string, readonly ResolvedOperation[]>> =
    options.part === undefined
      ? resolve(undefined)
      : Object.assign(
          {},
          resolve(options.part),
          ...plan.parts
            .filter((part) => splitPseudoPart(part)?.host === options.part)
            .map(resolve),
        )
  const output: Record<string, ResolvedProps> = {}
  const pseudoElements: Array<[string, PseudoElement, ResolvedProps]> = []
  for (const [part, operations] of Object.entries(selected)) {
    const pseudo = splitPseudoPart(part)
    if (pseudo)
      pseudoElements.push([
        pseudo.host,
        pseudo.pseudo,
        lowerPseudoElement(
          operations,
          system,
          pseudo.host,
          pseudo.pseudo,
          baseOperations(selected, pseudo.host, pseudo.pseudo),
        ),
      ])
    else
      output[part] = lowerCssOperations(
        operations,
        system,
        part,
        options.useClassName,
        options.namespace,
      )
  }
  const index = extensionIndex(plan)
  if (pseudoCss)
    for (const [name, current] of Object.entries(output)) {
      if (index.sources.has(name))
        output[name] = {
          ...current,
          className: [
            ...new Set(`${current.className ?? ''} _s`.split(' ')),
          ].join(' '),
        }
    }
  const extensions =
    options.part === undefined
      ? plan.extensions
      : (index.extensions.get(options.part) ?? [])
  // Context markers per part and context name: the last applicable one wins,
  // so a variant block replaces the base marker of the same context.
  const markers = new Map<string, Map<string, string>>()
  for (const extension of extensions) {
    const pseudo = splitPseudoPart(extension.origin.part)
    if (pseudo)
      throw new Error(
        `Toned CSS: ${extension.token} cannot be set inside '::${pseudo.pseudo}' of ${pseudo.host}; a pseudo element takes token fields only`,
      )
    const part = output[extension.origin.part]
    if (!part) continue
    const predicate = evaluatePredicate(
      selectPredicate(extension),
      facts,
      'web',
      true,
      extension.origin.part,
    )
    if (predicate === FALSE) continue
    if (extension.token === '$grid' || extension.token === '$area') continue // platform compiler already materialized its layout fields
    if (!unconditional(predicate))
      throw new Error(
        `Toned CSS: ${extension.token} cannot be conditional on a browser fact`,
      )
    if (extension.token === '$$context') {
      const byName = markers.get(extension.origin.part) ?? new Map()
      for (const marker of [extension.value].flat() as string[])
        byName.set(marker.split('=')[0]!, marker)
      markers.set(extension.origin.part, byName)
      continue
    }
    if (extension.token === '$pseudoRules') {
      const effect = extension.value as { token: string; value: unknown }
      const vocabulary: readonly unknown[] =
        system.system[effect.token]?.values ?? []
      if (options.useClassName === false || !vocabulary.includes(effect.value))
        throw new Error(
          `Toned CSS: pseudoRules token ${effect.token} requires a finite generated class`,
        )
      const namespace =
        system.id && options.namespace !== false ? `${system.id}--` : ''
      const family = new Set(
        vocabulary.map(
          (value) => `${namespace}${effect.token}_${valueClassName(value)}`,
        ),
      )
      const classes = (part.className ?? '')
        .split(/\s+/)
        .filter((name) => name && !family.has(name))
      classes.push(
        `${namespace}${effect.token}_${valueClassName(effect.value)}`,
      )
      output[extension.origin.part] = {
        ...part,
        className: [...new Set(classes)].join(' '),
      }
    }
    if (extension.token === 'className')
      output[extension.origin.part] = {
        ...part,
        className: `${part.className ?? ''} ${String(extension.value)}`.trim(),
      }
    if (extension.token === '$webRules') {
      if (!isWebRules(extension.value))
        throw new Error('Toned CSS: $webRules requires a webRules declaration')
      output[extension.origin.part] = {
        ...part,
        className:
          `${part.className ?? ''} ${compileWebRules(extension.value, system.id ?? 'legacy').className}`.trim(),
      }
    }
  }
  const namespace =
    system.id && options.namespace !== false ? `${system.id}--` : ''
  for (const [name, byName] of markers) {
    const part = output[name]!
    const classes = [...byName.values()].flatMap((marker) =>
      markerClasses(marker).map((marker) => `${namespace}${marker}`),
    )
    output[name] = {
      ...part,
      className: [
        ...new Set([...(part.className ?? '').split(' '), ...classes]),
      ]
        .filter(Boolean)
        .join(' '),
    }
  }
  for (const [host, , pseudo] of pseudoElements) {
    const part = output[host]
    if (!part) continue
    const { className, style } =
      system.id && options.namespace !== false
        ? namespaceOutput(pseudo, system.id, {
            externalCssVariables: system.system.externalCssVariables,
          })
        : pseudo
    output[host] = {
      ...part,
      className: [
        ...new Set([
          ...(part.className ?? '').split(' '),
          ...(className ?? '').split(' '),
        ]),
      ]
        .filter(Boolean)
        .join(' '),
      style: { ...part.style, ...style },
    }
  }
  // A part that writes a pseudo-element bridge's parameter carries the
  // bridge's marker, the only class its reader selects (dom/generate.ts).
  const bridges = (
    system.system as {
      bridges?: Readonly<
        Record<string, { selector: string; properties: readonly string[] }>
      >
    }
  ).bridges
  if (bridges)
    for (const [name, part] of Object.entries(output)) {
      if (!part.style) continue
      const markers: string[] = []
      for (const [bridge, config] of Object.entries(bridges)) {
        if (!isPseudoBridge(config)) continue
        for (const prop of config.properties)
          if (bridgeVarName(bridge, prop) in part.style)
            markers.push(`${namespace}${bridgeMarker(bridge, prop)}`)
      }
      if (markers.length)
        output[name] = {
          ...part,
          className: [
            ...new Set([...(part.className ?? '').split(' '), ...markers]),
          ]
            .filter(Boolean)
            .join(' '),
        }
    }
  return output
}

/**
 * The operations a pseudo element's value falls back to: its base's
 * (core/pseudo-elements.ts). A conditional own state value a direction also
 * sets is refused: CSS falls back to the direction's value, and the
 * parameter chain can only fall back to the base's.
 */
function baseOperations(
  selected: Readonly<Record<string, readonly ResolvedOperation[]>>,
  host: string,
  pseudo: PseudoElement,
): readonly ResolvedOperation[] {
  const spec = pseudoElementSpec(pseudo)
  if (!spec?.base) return []
  if (spec.state)
    for (const operation of selected[pseudoPart(host, pseudo)] ?? []) {
      if (unconditional(operation.predicate)) continue
      for (const other of PSEUDO_ELEMENTS) {
        if (other.base !== spec.base || other.state) continue
        if (
          selected[pseudoPart(host, other.name)]?.some(
            (direction) => direction.field === operation.field,
          )
        )
          throw new Error(
            `Toned CSS: '${spec.selector}' of ${host} sets ${operation.field} under a condition, and '${other.selector}' sets it too; when the condition is unmet CSS shows the direction's value, which a state cannot fall back to. Set it on the direction's own block, or set the state's value unconditionally`,
          )
      }
    }
  return selected[pseudoPart(host, spec.base)] ?? []
}

/**
 * A pseudo element's operations, lowered with no atomic classes (a generated
 * class styles the host, not its pseudo element), as host parameters: each
 * field becomes `--toned-<pseudo>-<field>` with its marker class, which the
 * generated `::<pseudo>` rule reads. The condition parameters (rule guards
 * and the predicates a compound condition builds) keep their names; the host
 * resolves them, so a condition reads the host's state.
 */
function lowerPseudoElement(
  operations: readonly ResolvedOperation[],
  system: TokenSystem<AnyDeclaration>,
  host: string,
  pseudo: PseudoElement,
  base: readonly ResolvedOperation[] = [],
): ResolvedProps {
  // An own state or a direction sets only its fields; lowered after its
  // base's operations, a conditional value falls back to the base's value.
  const own = base.length
    ? new Set(
        Object.keys(
          lowerCssOperations(operations, system, host, false, false).style,
        ),
      )
    : undefined
  const all = lowerCssOperations(
    [...base, ...operations],
    system,
    host,
    false,
    false,
  )
  const lowered = own
    ? {
        ...all,
        style: Object.fromEntries(
          Object.entries(all.style).filter(
            ([field]) =>
              own.has(field) ||
              field.startsWith('--toned-rule-') ||
              field.startsWith('--toned-predicate-'),
          ),
        ),
      }
    : all
  const generated = pseudoElementFields(system.system, !!system.id)
  const classes = new Set<string>(['_'])
  const style: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(lowered.style)) {
    if (
      field.startsWith('--toned-rule-') ||
      field.startsWith('--toned-predicate-')
    ) {
      style[field] = value
      continue
    }
    if (!generated.has(field))
      throw new Error(
        `Toned CSS: '::${pseudo}' of ${host} sets ${field}, which no token value generates; a pseudo element draws only the fields generate() writes a rule for`,
      )
    // A keyword in a custom property is that property's own keyword, so it
    // takes a marker whose rule writes it whole (dom/generate.ts).
    if (isCssWideKeyword(value)) {
      classes.add(pseudoKeywordMarker(pseudo, field, String(value)))
      continue
    }
    classes.add(pseudoMarker(pseudo, field))
    // A chain with no value falls back to `revert-layer`: on the host's
    // custom property, with no layer under it, that inherits the parent's
    // value for the same pseudo element. The guaranteed-invalid value
    // leaves the pseudo element's own rule to step aside instead.
    style[pseudoParameter(pseudo, field)] =
      typeof value === 'string'
        ? value.replaceAll(', revert-layer)', ', initial)')
        : serializeCssValue(field, value)
  }
  return { className: [...classes].join(' '), style }
}
