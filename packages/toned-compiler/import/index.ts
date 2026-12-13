import { brandAnimations } from './animations.ts'
/**
 * `toned import`: an HTML page and its CSS, as toned sketches.
 *
 * The page's declarations are inventoried, clustered into a vocabulary (or
 * mapped onto a given system's), and each one gets exactly one outcome: a
 * token, raw with a reason, or structural with a reason. The markup becomes
 * one sketch per top-level section; rules with no toned form go to a
 * marker-anchored structural stylesheet; inline scripts become one effect.
 *
 * @module import
 */
import {
  parseStylesheet,
  type SourceDeclaration,
  type SourceRule,
} from './css.ts'
import { documentLayer, focusRingRewrites } from './document.ts'
import {
  brandSource,
  effectsSource,
  externalScripts,
  headSource,
  pageSource,
  sketchSource,
  structuralCss,
  vocabularySource,
  type EffectScript,
  componentSource,
  sheetsSource,
  stylesSource,
  builtSource,
} from './emit.ts'
import { attr, classes, readPage, walk, type HtmlElement } from './html.ts'
import { mergeSectionPlans } from './merge.ts'
import { brandParameters } from './parameters.ts'
import {
  mappings,
  reportMarkdown,
  tally,
  TARGETS,
  type DeclarationRecord,
  type Report,
} from './report.ts'
import { routePages } from './routes.ts'
import {
  readDynamic,
  relativeImports,
  servedImports,
  servedImportsAtRuntime,
  hookScriptClasses,
  renameScriptClasses,
  rewriteScript,
  builtClassValues,
  madeTags,
  scriptSelectedClasses,
  scriptListedClasses,
  scriptOwnClasses,
  writeBuiltClasses,
  unsureBuiltTags,
  scriptClassReferences,
  scriptSelectorClasses,
  unplacedClassMentions,
} from './scripts.ts'
import { expandIs, parseSelectorList, type Dynamic } from './selector.ts'
import {
  anchoredBuilt,
  looseBuiltTags,
  buildSections,
  planBuilt,
  planRules,
  SCRIPT_BUILT,
  leftOut,
  builtCanMatch,
  setsDisplay,
  structuralReason,
  type PlannedRule,
  type Rules,
  type StructureResult,
  documentStopCovers,
} from './structure.ts'
import { tokenRules } from './tokens.ts'
import {
  camel,
  measureClamp,
  colorVariables,
  isColorValue,
  measureColor,
  resolveVars,
  toPx,
} from './values.ts'
import {
  buildVocabulary,
  classify,
  composedRuleName,
  composedRules,
  composedType,
  declaredProperties,
  roleOf,
  rolesByRule,
  type Outcome,
  type TypeRole,
  type Use,
  type Vocabulary,
} from './vocabulary.ts'

const targetIds = new WeakMap<HtmlElement, number>()
let nextTarget = 0
/** A stable number for an element, to key it beside its pseudo-elements. */
const targetId = (element: HtmlElement) => {
  let id = targetIds.get(element)
  if (id === undefined) targetIds.set(element, (id = nextTarget++))
  return id
}

export type { Outcome, Report, Vocabulary }

export interface ImportOptions {
  /** The page's file name, for the report and the effects header. */
  page: string
  html: string
  /** A linked stylesheet's or external script's text; undefined when unreadable. */
  readAsset: (href: string) => string | undefined
  /** A system's vocabulary; without one, the page's own is built. */
  system?: { name: string; vocabulary: Vocabulary }
  /** Where sketches import `defineSketch` from. */
  sketchModule?: string
  /**
   * Zero tolerance: each distinct colour, length and duration keeps its own
   * token, and lengths off the shared scale become brand steps. For a port
   * that must render exactly as the page did; without it, near values merge.
   */
  exact?: boolean
  /**
   * A prefix for every class the port keeps: one structural CSS or a script
   * still reads. The markup, the structural CSS, the effects and each read
   * external script carry the prefixed name, so a kept class is a marker the
   * app's own class rules allow, such as `hq-`.
   */
  classPrefix?: string
  /**
   * Each imported page's path to the route that serves it in the port. Links
   * to those pages, in the markup and in every script, take the route.
   */
  routes?: Readonly<Record<string, string>>
}

export interface ImportResult {
  /** File name to contents. */
  files: Record<string, string>
  report: Report
}

const SCRIPT_TYPES = /^(|text\/javascript|application\/javascript|module)$/i
const EXACT = { color: 0, length: 0, duration: 0 }
const ROOT_SELECTOR = /^\s*(:root|html)\s*$/

/** Where a page's declaration and rule ids start: after the pages before it. */
export interface FirstIds {
  firstId: number
  firstRuleId: number
}

/** A page read and planned: everything its vocabulary is built from. */
export type PageAnalysis = ReturnType<typeof analysePage>

/** A page's part of the brand, against a vocabulary. */
export type PageBrand = ReturnType<typeof planBrand>

export function importPage(input: ImportOptions): ImportResult {
  const analysis = analysePage(input)
  const vocab = pageVocabulary([analysis], analysis.rootVars, input)
  const brand = planBrand(analysis, vocab)
  return emitPage(analysis, brand, vocab)
}

/** The vocabulary of one or more analysed pages: the system's, or their own. */
export function pageVocabulary(
  pages: readonly PageAnalysis[],
  rootVars: ReadonlyMap<string, string>,
  options: Pick<ImportOptions, 'system' | 'exact'>,
): Vocabulary {
  const uses = pages.flatMap((page) =>
    page.uses.filter((use) => !page.rootDeclaration.has(use.id)),
  )
  const vocab =
    options.system?.vocabulary ??
    buildVocabulary(uses, rootVars, options.exact ? EXACT : undefined, {
      types: pages.flatMap((page) =>
        [...composedOn(page).values()].flatMap((own) =>
          own.type ? [own.type] : [],
        ),
      ),
      rules: pages.flatMap((page) =>
        [...composedOn(page).values()].flatMap((own) =>
          Object.values(own.rules ?? {}),
        ),
      ),
    })
  const roles = rolesByRule(
    pages.flatMap((page) => page.uses),
    vocab,
  )
  if (!options.system) vocab.properties = declaredProperties(uses, vocab, roles)
  return vocab
}

/** The type each styled block composes from two or more rules, by block. */
interface Composed {
  type?: Partial<TypeRole>
  rules?: Record<string, string>
}

/** What several rules compose on each element: its type and border rules. */
function composedOn(
  analysis: Pick<PageAnalysis, 'structure' | 'uses'>,
): Map<Rules, Composed> {
  const { structure, uses } = analysis
  const useById = new Map(uses.map((use) => [use.id, use]))
  const out = new Map<Rules, Composed>()
  const visit = (block: Rules) => {
    const ids = structure.sources.get(block)
    const own = Object.entries(block).flatMap(([key, value]) => {
      if (typeof value === 'object') {
        visit(value)
        return []
      }
      const use = useById.get(ids?.get(key) ?? -1)
      return use ? [use] : []
    })
    const type = composedType(own)
    const rules = composedRules(own)
    if (type || rules) out.set(block, { type, rules })
  }
  for (const section of structure.sections)
    for (const block of Object.values(section.styles)) visit(block)
  return out
}

/** Read a page: its rules, scripts, markup plan and every declaration's use. */
export function analysePage(input: ImportOptions, ids?: FirstIds) {
  const routes = input.routes ?? {}
  const options: ImportOptions = {
    ...input,
    html: routePages(input.html, routes),
    readAsset: (href) => {
      const text = input.readAsset(href)
      return text === undefined || !/\.m?js([?#]|$)/.test(href)
        ? text
        : routePages(text, routes)
    },
  }
  const page = readPage(options.html)
  const notes: string[] = []
  const unreadStylesheets: string[] = []

  // 1. Stylesheets in document order, then style attributes.
  const rules: SourceRule[] = []
  const declarations: SourceDeclaration[] = []
  let firstId = ids?.firstId ?? 0
  let firstRuleId = ids?.firstRuleId ?? 0
  /** A stylesheet's text; `at` is where a linked sheet sits in the page, its own lines start at 1. */
  type StyleSource = { line: number; at?: number; origin: string; text: string | undefined }
  const sources: StyleSource[] = [
    ...page.styles.map((style, index): StyleSource => ({
      line: style.line,
      origin: `style:${index}`,
      text: style.text,
    })),
    ...page.links.map((link): StyleSource => ({
      line: 1,
      at: link.line,
      origin: link.href,
      text: options.readAsset(link.href),
    })),
  ].sort((a, b) => (a.at ?? a.line) - (b.at ?? b.line))
  for (const source of sources) {
    if (source.text === undefined) {
      unreadStylesheets.push(source.origin)
      continue
    }
    const parsed = parseStylesheet(source.text, {
      origin: source.origin,
      line: source.line,
      firstId,
      firstRuleId,
    })
    rules.push(...parsed.rules)
    declarations.push(...parsed.declarations)
    firstId = parsed.nextId
    firstRuleId = parsed.nextRule
  }
  const inline = new Map<HtmlElement, SourceDeclaration[]>()
  const inlineIds = new Set<number>()
  for (const style of page.inlineStyles) {
    const parsed = parseStylesheet(style.value, {
      origin: 'style attribute',
      line: style.line,
      inline: `<${style.element.tag}${classes(style.element)
        .map((c) => `.${c}`)
        .join('')}> style`,
      firstId,
      firstRuleId,
    })
    inline.set(style.element, parsed.declarations)
    for (const declaration of parsed.declarations) inlineIds.add(declaration.id)
    declarations.push(...parsed.declarations)
    firstId = parsed.nextId
    firstRuleId = parsed.nextRule
  }

  // 2. Scripts: what they change, read from inline and readable external ones.
  const inlineScripts = page.scripts.filter(
    (script) => !script.src && SCRIPT_TYPES.test(script.type ?? ''),
  )
  const external = page.scripts
    .filter((script) => script.src)
    .map((script) => ({
      src: script.src!,
      text: options.readAsset(script.src!),
    }))
  // A file an inline script imports at runtime is served like a script tag's.
  for (const script of inlineScripts)
    for (const src of servedImports(script.text))
      if (!external.some((known) => known.src === src))
        external.push({ src, text: options.readAsset(src) })
  // A module's relative imports run with it: read, rewritten and served too.
  for (let i = 0; i < external.length; i++) {
    const { src, text } = external[i]!
    if (text === undefined) continue
    for (const specifier of relativeImports(text)) {
      const url = new URL(specifier, new URL(src, 'file:///'))
      const resolved = url.protocol === 'file:' ? url.pathname : url.href
      if (external.some((script) => script.src === resolved)) continue
      external.push({ src: resolved, text: options.readAsset(resolved) })
    }
  }
  const dynamic = readDynamic([
    ...inlineScripts.map((script) => script.text),
    ...external.flatMap((script) => (script.text ? [script.text] : [])),
  ])

  // 3. Root variables, and the ones the page changes at runtime.
  const rootVars = new Map<string, string>()
  const runtimeVars = new Set<string>()
  const rootDeclaration = new Set<number>()
  /** The root declarations' ids, by the variable each sets. */
  const rootIds = new Map<string, number[]>()
  /** Every value each variable is assigned, anywhere on the page. */
  const assigned = new Map<string, string[]>()
  const assign = (name: string, value: string) =>
    assigned.set(name, [...(assigned.get(name) ?? []), value])
  for (const rule of rules) {
    const isRoot =
      rule.kind === 'style' &&
      !rule.atRules.length &&
      rule.selector.split(',').every((part) => ROOT_SELECTOR.test(part))
    for (const declaration of rule.declarations) {
      if (!declaration.property.startsWith('--')) continue
      assign(declaration.property, declaration.value)
      if (isRoot) {
        rootVars.set(declaration.property, declaration.value)
        rootDeclaration.add(declaration.id)
        rootIds.set(declaration.property, [
          ...(rootIds.get(declaration.property) ?? []),
          declaration.id,
        ])
      } else runtimeVars.add(declaration.property)
    }
  }
  for (const declarations of inline.values())
    for (const declaration of declarations)
      if (declaration.property.startsWith('--')) {
        runtimeVars.add(declaration.property)
        assign(declaration.property, declaration.value)
      }
  const scriptText = [
    ...inlineScripts.map((script) => script.text),
    ...external.map((script) => script.text ?? ''),
  ].join('\n')
  const scriptVars = new Set<string>()
  // A script assigns a variable through setProperty, or declares it in a
  // style attribute of the markup it builds.
  const written = [
    ...[...scriptText.matchAll(/setProperty\(\s*(['"`])(--[\w-]+)\1/g)].map(
      (match) => match[2]!,
    ),
    ...[...scriptText.matchAll(/style=(['"])([^'"]*)\1/g)].flatMap((match) =>
      [...match[2]!.matchAll(/(?:^|;)\s*(--[\w-]+)\s*:/g)].map(
        (declaration) => declaration[1]!,
      ),
    ),
  ]
  for (const name of written) {
    runtimeVars.add(name)
    scriptVars.add(name)
  }
  // A variable the page reassigns is read through var(), so its root value
  // stays a declaration on Html: the base the reassignments override.
  for (const name of runtimeVars) {
    rootVars.delete(name)
    for (const id of rootIds.get(name) ?? []) rootDeclaration.delete(id)
  }
  // A variable the page only assigns colours (a script may write anything).
  const colorVars = colorVariables(
    new Map(
      [...assigned].filter(
        ([name]) => runtimeVars.has(name) && !scriptVars.has(name),
      ),
    ),
    rootVars,
  )

  // 4. Plan every rule against the sections' markup, and the elements
  // scripts build that can be parts.
  const markupScope = page.sections.flatMap(
    (section) => section.elements ?? [...walk(section.element)],
  )
  const carried = new Set(markupScope.flatMap((element) => classes(element)))
  const parted = builtParts(page, dynamic, inlineScripts, external)
  // A ring colour under an ancestor is planned as that ancestor's --focus-ring.
  const ringRewrites = focusRingRewrites(rules)
  const ringIds = new Set(
    [...ringRewrites.values()].flatMap((rule) =>
      rule.declarations.map((d) => d.id),
    ),
  )
  const planDynamic = {
    ...dynamic,
    markupStates: new Set(
      [...dynamic.stateClasses].filter((name) => carried.has(name)),
    ),
  }
  const markupSet = new Set(markupScope)
  let scope: HtmlElement[]
  let planned: PlannedRule[]
  let built: ReturnType<typeof planBuilt>['plan']
  // A key whose copies cannot be told apart by where they sit is refused:
  // its elements stay in the built elements' layer, and the rules replan.
  for (;;) {
    scope = [...markupScope, ...parted.keys()]
    planned = planRules(
      rules.map((rule) => ringRewrites.get(rule.id) ?? rule),
      planDynamic,
      scope,
      page.root,
      new Set(parted.keys()),
    )
    const result = planBuilt(planned, parted, markupSet)
    built = result.plan
    if (!result.refused.size) break
    for (const [element, key] of parted)
      if (result.refused.has(key)) parted.delete(element)
  }
  const plannedOf = new Map<number, PlannedRule>(
    planned.map((rule) => [rule.rule.id, rule]),
  )

  // 5. One outcome per declaration.
  const resolved = new Map<number, { value: string; runtime: string[] }>()
  const valueOf = (declaration: SourceDeclaration) =>
    resolved.get(declaration.id)?.value ?? declaration.value
  const structural = new Map<number, string>()
  const uses: Use[] = []
  for (const declaration of declarations) {
    const value = resolveVars(declaration.value, rootVars, runtimeVars)
    resolved.set(declaration.id, value)
    const reason = inlineIds.has(declaration.id)
      ? undefined
      : structuralReason(declaration, plannedOf.get(declaration.ruleId))
    if (reason && !rootDeclaration.has(declaration.id)) {
      structural.set(declaration.id, reason)
      continue
    }
    uses.push({
      id: declaration.id,
      property: ringIds.has(declaration.id)
        ? '--focus-ring'
        : paintProperty(camel(declaration.property), value, colorVars),
      value: value.value,
      rule: declaration.ruleId,
      ...(value.runtime.length ? { runtime: value.runtime } : {}),
    })
  }
  const structure: StructureResult = buildSections(
    page,
    planned,
    inline,
    valueOf,
    rootDeclaration,
    built,
  )
  return {
    structure,
    options,
    page,
    notes,
    unreadStylesheets,
    rules,
    declarations,
    next: { firstId, firstRuleId } as FirstIds,
    inline,
    inlineScripts,
    external,
    dynamic,
    rootVars,
    rootDeclaration,
    scriptText,
    scriptVars,
    scope: markupScope,
    parted,
    planned,
    plannedOf,
    valueOf,
    structural,
    uses,
  }
}

/**
 * The elements scripts build that become parts, by the class value that
 * names each: an element the import knows the place of, whose whole class
 * value an effect writes as a constant it can rewrite. A head script, or an
 * inline module the effect cannot hold, keeps its classes, and so does a
 * value with a class a script selects or toggles as a state.
 */
function builtParts(
  page: { root: HtmlElement },
  dynamic: Dynamic,
  inlineScripts: readonly { text: string; head?: boolean }[],
  external: readonly { text?: string }[],
): Map<HtmlElement, string> {
  const kept = (script: { text: string; head?: boolean }) =>
    script.head || /^\s*import\s/m.test(script.text)
  const rewritable = new Set(
    [
      ...inlineScripts.filter((script) => !kept(script)),
      ...external.filter((script) => script.text !== undefined),
    ].flatMap((script) => [...builtClassValues(script.text!)]),
  )
  const fixed = new Set(
    inlineScripts
      .filter(kept)
      .flatMap((script) => [...builtClassValues(script.text)]),
  )
  // A tag without a class is keyed `<tag>`: the script writes a class into
  // every such tag, so each must be one the import can write and place.
  for (const script of [...inlineScripts, ...external])
    if (script.text)
      for (const tag of unsureBuiltTags(script.text)) fixed.add(tag)
  // An element a script makes and puts in the page without a class has no
  // markup to write one into; one it only preloads never reaches the page.
  for (const tag of dynamic.placed?.bareTags ?? []) fixed.add(tag)
  for (const tag of looseBuiltTags(dynamic, page.root)) fixed.add(tag)
  // An element a script makes with only state classes takes its tag's part,
  // given the class where it is made.
  const made = new Set(
    [
      ...inlineScripts.filter((script) => !kept(script)),
      ...external.filter((script) => script.text !== undefined),
    ].flatMap((script) => [...madeTags(script.text!, dynamic.stateClasses)]),
  )
  const parted = new Map<HtmlElement, string>()
  for (const element of anchoredBuilt(dynamic, page.root)) {
    // A state class is written as an attribute, so the part is keyed by the
    // element's other classes: the value the script sets before it adds one.
    const names = classes(element).filter(
      (name) => !dynamic.stateClasses.has(name),
    )
    const key =
      attr(element, 'class') === undefined || !names.length
        ? `<${element.tag}>`
        : names.join(' ')
    if (
      !(attr(element, 'class') !== undefined && !names.length
        ? made.has(key)
        : rewritable.has(key)) ||
      fixed.has(key)
    )
      continue
    parted.set(element, key)
  }
  return parted
}

/** A page's sections, motion, parameters, document layer and plans. */
export function planBrand(analysis: PageAnalysis, vocab: Vocabulary) {
  const { plannedOf, valueOf, rootDeclaration, rules, uses } = analysis
  const roles = rolesByRule(uses, vocab)
  const {
    sections,
    overrides,
    sources: valueSources,
    notes: foldNotes,
  } = analysis.structure

  const motion = brandAnimations({
    rules,
    uses: uses.filter((use) => !rootDeclaration.has(use.id)),
    valueOf,
    // An element and its pseudo-elements are separate targets, each playing
    // an animation of its own, under the conditions the selector sets.
    elementsOf: (ruleId) => {
      const targets = new Map<string, string[][]>()
      for (const applied of plannedOf.get(ruleId)?.applied ?? []) {
        const conditions = [...applied.plan.within, ...applied.plan.conditions]
        for (const element of applied.elements) {
          const target = `${targetId(element)}${applied.plan.pseudoElement ?? ''}`
          targets.set(target, [...(targets.get(target) ?? []), conditions])
        }
      }
      return targets
    },
  })
  const parameters = brandParameters(
    uses.filter((use) => !rootDeclaration.has(use.id)),
    rules.filter(
      (rule) => rule.kind === 'at-block' && /^@property\s/i.test(rule.selector),
    ),
  )
  const document = documentLayer(rules, valueOf)
  return {
    roles,
    sections,
    overrides,
    valueSources,
    foldNotes,
    motion,
    parameters,
    document,
    plans: mergeSectionPlans(sections),
    /** The variables the page's values read at runtime, sorted. */
    runtime: [...new Set(uses.flatMap((use) => use.runtime ?? []))].sort(),
  }
}

export interface EmitOptions {
  /** Where styles import the brand from; the brand is written beside the page without it. */
  brandModule?: string
}

/** A page's files and report, against a vocabulary and its brand plan. */
export function emitPage(
  analysis: PageAnalysis,
  brand: PageBrand,
  vocab: Vocabulary,
  emit: EmitOptions = {},
): ImportResult {
  const {
    options,
    page,
    notes,
    unreadStylesheets,
    rules,
    declarations,
    inlineScripts,
    external,
    dynamic,
    rootDeclaration,
    scope,
    parted,
    structural,
    uses,
    plannedOf,
    valueOf,
  } = analysis
  const {
    roles,
    sections,
    overrides,
    valueSources,
    foldNotes,
    motion,
    parameters,
    document,
  } = brand
  notes.push(...foldNotes)
  // A reduced-motion stop is carried when every animation it can reach
  // already stops under reduced motion.
  const allStop = Object.values(motion.animations).every(
    (animation) => animation.reducedMotion === 'none',
  )
  const ruleOf = new Map(rules.map((rule) => [rule.id, rule]))
  const declarationById = new Map(declarations.map((d) => [d.id, d]))
  const coveredByDocument = documentStopCovers(rules)
  const motionStop = (id: number): Outcome | undefined => {
    const declaration = declarationById.get(id)
    if (!declaration) return undefined
    const rule = ruleOf.get(declaration.ruleId)
    // The page's own `*` stop, or every animation's, already stops it.
    if (!rule || !(allStop || coveredByDocument(rule))) return undefined
    if (
      rule?.kind !== 'style' ||
      !rule.atRules.some((at) => /prefers-reduced-motion:\s*reduce/.test(at)) ||
      !(
        (declaration.property === 'animation' ||
          declaration.property === 'animation-name') &&
        declaration.value.trim() === 'none'
      )
    )
      return undefined
    return { kind: 'token', prop: 'animation.reducedMotion', token: 'none' }
  }
  const outcomes = new Map<number, Outcome>()
  for (const [id, reason] of structural) {
    const carried =
      motion.outcomes.get(id) ??
      document.outcomes.get(id) ??
      parameters.outcomes.get(id) ??
      motionStop(id)
    // Keyframes the brand declares leave the structural sheet.
    if (carried) structural.delete(id)
    outcomes.set(id, carried ?? { kind: 'structural', reason })
  }
  for (const use of uses) {
    const override = overrides.get(use.id)
    if (override) {
      outcomes.set(use.id, override)
      continue
    }
    if (rootDeclaration.has(use.id)) {
      const outcome = classify(
        { ...use, property: rootProperty(use.property, use.value) },
        vocab,
        roles,
      )
      outcomes.set(
        use.id,
        outcome.kind === 'token'
          ? outcome
          : {
              kind: 'raw',
              reason: 'a root variable, substituted where the page reads it',
            },
      )
      continue
    }
    outcomes.set(
      use.id,
      motion.outcomes.get(use.id) ??
        parameters.outcomes.get(use.id) ??
        classify(use, vocab, roles),
    )
  }
  if (outcomes.size !== declarations.length)
    throw new Error(
      `guarantee 4 broken: ${declarations.length} declarations in, ${outcomes.size} outcomes out`,
    )

  // An element a script builds carries no part, so the rules its subject can
  // match sit in the built elements' layer: those that match only built
  // elements, and a copy of each that matched the markup too (a tag reset,
  // `.stage img`). Below the parts, the markup's elements keep their own.
  const layered = new Map<number, Map<number, string>>()
  for (const rule of rules) {
    if (rule.kind !== 'style') continue
    const reason = plannedOf.get(rule.id)?.reason
    const written =
      reason === SCRIPT_BUILT
        ? rule.declarations
            .filter((d) => structural.has(d.id))
            .map((d) => [d.id, structural.get(d.id)!] as const)
        : reason === undefined &&
            builtCanMatch(
              rule.selector,
              dynamic,
              page.root,
              new Set(parted.keys()),
              rule.declarations.every(
                (d) => d.property === 'animation-play-state',
              )
                ? rules
                : undefined,
              setsDisplay(rule),
            )
          ? rule.declarations
              .filter(
                (d) => !structural.has(d.id) && !rootDeclaration.has(d.id),
              )
              .map(
                (d) =>
                  [
                    d.id,
                    'a script builds its subject too; the markup carries this in its parts',
                  ] as const,
              )
          : []
    if (written.length) layered.set(rule.id, new Map(written))
  }
  // The brand names the keyframes it carries; a layered rule plays them as
  // the page wrote them, so their frames are written beside it.
  const played = new Set<string>()
  for (const rule of rules)
    for (const declaration of rule.declarations)
      if (
        layered.get(rule.id)?.has(declaration.id) &&
        /^animation(-name)?$/.test(declaration.property)
      )
        for (const word of valueOf(declaration).split(/[\s,]+/))
          played.add(word)
  for (const rule of rules) {
    const name = rule.atRules
      .map((at) => /^@(?:-webkit-)?keyframes\s+([\w-]+)/.exec(at)?.[1])
      .find(Boolean)
    if (!name || !played.has(name) || layered.has(rule.id)) continue
    if (rule.declarations.some((d) => structural.has(d.id))) continue
    layered.set(
      rule.id,
      new Map(
        rule.declarations.map((d) => [
          d.id,
          'keyframes an element a script builds plays, as the page wrote them',
        ]),
      ),
    )
  }

  // 6. Scripts: rewritten into one effect, the rest listed.
  const unrewritten: Report['scripts']['unrewritten'] = []
  let rewritten = 0
  // A head script runs before first paint, so it stays in the head.
  const inlineHead = new Map<number, string>()
  const effects: EffectScript[] = inlineScripts.map((script) => {
    if (/^\s*import\s/m.test(script.text)) {
      unrewritten.push({
        origin: 'inline module',
        line: script.line,
        reason: 'a module with imports cannot run inside the effect',
      })
      return { line: script.line, code: script.text, skipped: 'imports' }
    }
    const result = rewriteScript(script.text, dynamic.stateClasses, script.line)
    rewritten += result.rewritten
    for (const item of result.unrewritten)
      unrewritten.push({ origin: options.page, ...item })
    if (script.head) {
      inlineHead.set(script.line, result.code.trim())
      return { line: script.line, code: '' }
    }
    return { line: script.line, code: servedImportsAtRuntime(result.code) }
  })
  // A read external script is rewritten the same way; the page serves the
  // rewrite from public/. Its first line is line 1.
  const externalCode = new Map<string, string>()
  for (const script of external) {
    if (script.text === undefined) {
      unrewritten.push({
        origin: script.src,
        line: 0,
        reason: 'external script, not read',
      })
      continue
    }
    const result = rewriteScript(script.text, dynamic.stateClasses, 1)
    rewritten += result.rewritten
    for (const item of result.unrewritten)
      unrewritten.push({ origin: script.src, ...item })
    externalCode.set(script.src, result.code)
  }

  // 7. Markup: classes that structural CSS or scripts still read stay.
  const files: Record<string, string> = {}
  // The sheet's declarations: a rule nothing can match stays in the report only.
  const written = new Map(
    [...structural].filter(([, reason]) => !leftOut(reason)),
  )
  const keptClasses = new Set<string>()
  for (const rule of rules)
    if (
      rule.kind === 'style' &&
      (layered.has(rule.id) || rule.declarations.some((d) => written.has(d.id)))
    )
      for (const complex of parseSelectorList(rule.selector).flatMap(expandIs))
        for (const compound of complex.compounds)
          for (const simple of compound.simples)
            if (simple.kind === 'class') keptClasses.add(simple.name)
  const scriptTexts = [
    ...inlineScripts.map((script) => script.text),
    ...external.map((script) => script.text ?? ''),
  ]
  const references = scriptClassReferences(scriptTexts)
  const markupClasses = new Set(scope.flatMap((element) => classes(element)))
  // A class no kept rule reads and a script only selects is a hook: the
  // element carries it as `data-hook`, which no stylesheet can reach.
  const selected = scriptSelectorClasses(scriptTexts)
  const hookClasses = new Set(
    [...markupClasses].filter(
      (name) =>
        selected.has(name) &&
        !keptClasses.has(name) &&
        !dynamic.stateClasses.has(name),
    ),
  )
  // A built part's name a script selects is a hook too, when every value the
  // scripts write it in is a part's: the parts carry it as the hook.
  const builtKeys = new Set(parted.values())
  // A name a script styles itself is its own, not a loose page name.
  const looseNames = new Set(
    scriptTexts.flatMap((text) => {
      const own = scriptOwnClasses(text)
      return [...builtClassValues(text)]
        .filter((value) => !builtKeys.has(value))
        .flatMap((value) => value.split(' '))
        .filter((name) => !own.has(name))
    }),
  )
  const listed = scriptListedClasses(scriptTexts)
  const scriptSelected = scriptSelectedClasses(scriptTexts)
  for (const key of builtKeys)
    for (const name of key.startsWith('<') ? [] : key.split(' '))
      if (
        scriptSelected.has(name) &&
        !keptClasses.has(name) &&
        !looseNames.has(name) &&
        !listed.has(name) &&
        !dynamic.stateClasses.has(name)
      )
        hookClasses.add(name)
  // A script writes a built part's class as the server publishes it, beside
  // any class of its value a rule above still reads.
  if (builtKeys.size) {
    const names = (key: string) => (key.startsWith('<') ? [] : key.split(' '))
    const parts = new Map(
      [...builtKeys].map((key) => [
        key,
        {
          kept: names(key)
            .filter(
              (name) =>
                keptClasses.has(name) ||
                (scriptSelected.has(name) && !hookClasses.has(name)),
            )
            .join(' '),
          hooks: names(key)
            .filter((name) => hookClasses.has(name))
            .join(' '),
        },
      ]),
    )
    for (const effect of effects)
      if (effect.code && !effect.skipped)
        effect.code = writeBuiltClasses(effect.code, parts)
    for (const [src, code] of externalCode)
      externalCode.set(src, writeBuiltClasses(code, parts))
  }
  // A name the scripts write only into the parts they build is the parts'
  // class there: the markup need not keep it.
  const partNames = new Set(
    [...builtKeys].flatMap((key) =>
      key.startsWith('<') ? [] : key.split(' '),
    ),
  )
  const partOnly = (name: string) =>
    partNames.has(name) &&
    !looseNames.has(name) &&
    !listed.has(name) &&
    !scriptSelected.has(name)
  for (const name of markupClasses)
    if (references.has(name) && !hookClasses.has(name) && !partOnly(name))
      keptClasses.add(name)
  for (const name of dynamic.stateClasses) keptClasses.delete(name)
  if (hookClasses.size) {
    for (const effect of effects)
      if (effect.code) effect.code = hookScriptClasses(effect.code, hookClasses)
    for (const [line, code] of inlineHead)
      inlineHead.set(line, hookScriptClasses(code, hookClasses))
    for (const script of external) {
      const code = externalCode.get(script.src)
      if (code !== undefined)
        externalCode.set(
          script.src,
          hookScriptClasses(
            code,
            hookClasses,
            scriptOwnClasses(script.text ?? code),
          ),
        )
    }
    const unplaced = (origin: string, code: string, firstLine: number) => {
      for (const { line, name } of unplacedClassMentions(code, hookClasses))
        unrewritten.push({
          origin,
          line: firstLine + line,
          reason: `.${name} is named in text the import cannot read as a selector; the element carries it only as data-hook`,
        })
    }
    for (const script of inlineScripts)
      unplaced(options.page, script.text, script.line)
    for (const script of external)
      if (script.text) unplaced(script.src, script.text, 1)
  }
  // A state is a data attribute; every other class a script or the CSS reads
  // carries the prefix wherever it is named.
  const prefix = options.classPrefix ?? ''
  // Only a class the markup carries is renamed: a class a script builds and
  // styles itself keeps its name, in its script and in the page's CSS alike.
  const marker = (name: string) =>
    prefix && keptClasses.has(name) && markupClasses.has(name)
      ? `${prefix}${name}`
      : undefined
  const className = (name: string) => marker(name) ?? name
  // A name a script writes and styles itself is its own there.
  const renameIn = (code: string, own = scriptOwnClasses(code)) =>
    renameScriptClasses(code, (name) =>
      own.has(name) ? undefined : marker(name),
    )
  if (prefix) {
    for (const effect of effects)
      if (effect.code) effect.code = renameIn(effect.code)
    for (const [line, code] of inlineHead) inlineHead.set(line, renameIn(code))
    const renamed = new Set(
      [...keptClasses].filter((name) => markupClasses.has(name)),
    )
    const unplaced = (origin: string, code: string, firstLine: number) => {
      const own = scriptOwnClasses(code)
      for (const { line, name } of unplacedClassMentions(code, renamed))
        if (!own.has(name))
          unrewritten.push({
            origin,
            line: firstLine + line,
            reason: `.${name} is named in text the import cannot read as a selector; it keeps its old name there`,
          })
    }
    for (const script of inlineScripts)
      unplaced(options.page, script.text, script.line)
    for (const script of external)
      if (script.text) unplaced(script.src, script.text, 1)
    for (const script of external) {
      const code = externalCode.get(script.src)
      if (code !== undefined)
        externalCode.set(
          script.src,
          renameIn(code, scriptOwnClasses(script.text ?? code)),
        )
    }
  }
  for (const script of external) {
    const code = externalCode.get(script.src)
    if (code !== undefined && code !== script.text)
      files[`public/${script.src.replace(/^\/+/, '')}`] = code
  }

  const dropped: { line: number; reason: string }[] = []
  const sketchModule = options.sketchModule ?? '../define.ts'
  for (const section of sections) {
    // The document section is written only when a rule styles html or body.
    if (section.only && !Object.keys(section.styles).length) continue
    if (section.built) continue
    files[`${section.name}.sketch.tsx`] = sketchSource(section, {
      sketchModule,
      keptClasses,
      className,
      stateClasses: dynamic.stateClasses,
      hookClasses,
      dropped,
    })
  }
  // The port: per section, a brand stylesheet of tokens and a component.
  if (!options.system) {
    const numeric = new Set(
      Object.entries(parameters.parameters)
        .filter(
          ([, type]) =>
            type === 'number' ||
            (!Array.isArray(type) &&
              type.syntax === '<number>' &&
              !type.values),
        )
        .map(([name]) => name),
    )
    const composed = composedOn(analysis)
    const composedOf = (block: Rules, prop: string) => {
      const own = composed.get(block)
      if (prop !== 'typeRole') {
        const value = own?.rules?.[prop]
        return value === undefined ? undefined : composedRuleName(value)
      }
      const tuple = own?.type
      if (!tuple) return undefined
      const role = roleOf(vocab, tuple)
      if (!role)
        throw new Error(
          `the type ${JSON.stringify(tuple)} that rules compose on one element has no type role`,
        )
      return role
    }
    for (const section of sections) {
      if (section.only && !Object.keys(section.styles).length) continue
      const tokens = Object.fromEntries(
        Object.entries(section.styles).map(([part, rules]) => [
          part,
          tokenRules(
            rules,
            valueSources,
            (id) => outcomes.get(id),
            numeric,
            `${section.name} ${part} `,
            composedOf,
          ),
        ]),
      )
      const tokensOf = (part: string, rules: Rules) =>
        tokenRules(
          rules,
          valueSources,
          (id) => outcomes.get(id),
          numeric,
          `${section.name} ${part} `,
          composedOf,
        )
      const variants = Object.fromEntries(
        Object.entries(section.variants).map(([axis, { part, values }]) => [
          axis,
          {
            part,
            values: Object.fromEntries(
              Object.entries(values).map(([value, rules]) => [
                value,
                tokensOf(part, rules),
              ]),
            ),
          },
        ]),
      )
      files[`${section.name}.styles.ts`] = stylesSource(
        section,
        tokens,
        emit.brandModule,
        variants,
      )
      if (section.built) files[`${section.name}.tsx`] = builtSource(section)
      // The document's parts spread on the app's own <html> and <body>.
      else if (!section.only)
        files[`${section.name}.tsx`] = componentSource(section, {
          keptClasses,
          className,
          stateClasses: dynamic.stateClasses,
          hookClasses,
          dropped: [],
        })
    }
    files['sheets.ts'] = sheetsSource(
      sections
        .filter(
          (section) => !section.only || Object.keys(section.styles).length,
        )
        .map((section) => section.name)
        .sort(),
    )
  }
  for (const item of dropped)
    unrewritten.push({ origin: options.page, ...item })
  files['structural.css'] = structuralCss(rules, written, dynamic, className, {
    value: valueOf,
    layered,
  })
  files['effects.js'] = effectsSource(
    options.page,
    effects,
    externalScripts(page),
  )
  files['head.ts'] = headSource(
    options.page,
    page,
    (href) => !unreadStylesheets.includes(href),
    inlineHead,
  )
  files['page.tsx'] = pageSource(
    page.sections.filter((s) => !s.elements),
    page.body,
    sections.some((section) => section.built) && !options.system,
  )
  const { states, contexts, media } = brand.plans
  if (!options.system && !emit.brandModule) {
    files['vocabulary.ts'] = vocabularySource(vocab)
    files['brand.ts'] = brandSource(
      vocab,
      options.page.replace(/\.html?$/, '').replace(/[^\w-]+/g, '-'),
      contexts,
      states,
      media,
      brand.runtime.filter((name) => !(name in parameters.parameters)),
      motion.animations,
      parameters.parameters,
      document.document,
    )
  }

  // 8. The report.
  const records: DeclarationRecord[] = declarations.map((declaration) => ({
    id: declaration.id,
    origin: declaration.origin,
    line: declaration.line,
    selector: declaration.selector,
    atRules: declaration.atRules,
    property: declaration.property,
    value: declaration.value,
    outcome: outcomes.get(declaration.id)!,
  }))
  const count = (kind: Outcome['kind']) =>
    records.filter((record) => record.outcome.kind === kind).length
  const report: Report = {
    page: options.page,
    system: options.system?.name ?? 'none',
    counts: {
      declarations: declarations.length,
      outcomes: outcomes.size,
      token: count('token'),
      raw: count('raw'),
      structural: count('structural'),
      carried: count('carried'),
    },
    vocabulary: {
      colors: Object.keys(vocab.colors).length,
      alphas: vocab.alphas.length,
      fonts: Object.keys(vocab.fonts).length,
      type: Object.keys(vocab.type).length,
      radii: Object.keys(vocab.radii).length,
      shadows: Object.keys(vocab.shadows).length,
      materials: Object.keys(vocab.materials).length,
      widths: Object.keys(vocab.widths).length,
      fluid: Object.keys(vocab.fluid).length,
      ease: vocab.ease ? 1 : 0,
      durations: Object.keys(vocab.durations).length,
    },
    targets: TARGETS,
    structuralRules: rules.filter((rule) =>
      rule.declarations.some((d) => structural.has(d.id)),
    ).length,
    sections: sections.map((section) => ({
      name: section.name,
      file: `${section.name}.sketch.tsx`,
      parts: Object.keys(section.styles).length,
    })),
    mapping: mappings(records),
    raw: tally(records, 'raw'),
    structural: tally(records, 'structural'),
    media,
    scripts: { inline: inlineScripts.length, rewritten, unrewritten },
    unreadStylesheets,
    notes,
    declarations: records,
  }
  files['report.json'] = `${JSON.stringify(report, null, 2)}\n`
  files['report.md'] = reportMarkdown(report)
  return { files, report }
}

/**
 * A `background` that reads only colour variables sets a colour, as a
 * literal colour does: it is classified as `backgroundColor`.
 */
function paintProperty(
  property: string,
  value: { value: string; runtime: string[] },
  colors: ReadonlySet<string>,
) {
  return property === 'background' &&
    value.runtime.length &&
    isColorValue(value.value, colors)
    ? 'backgroundColor'
    : property
}

/** The property a root variable's value is classified as, by its value. */
function rootProperty(property: string, value: string) {
  if (measureColor(value)) return 'color'
  if (measureClamp(value)) return 'gap'
  if ((toPx(value) ?? 0) > 642) return 'maxWidth'
  return property
}
