/**
 * Structure: which rules become parts, and each part's styles.
 *
 * Every style rule is planned per selector. A rule with no toned form (`:has`,
 * a sibling combinator, a complex `:not`, an `@supports` block, keyframes)
 * goes whole to the structural stylesheet. The rest are matched against the
 * markup of each section: elements matched by the same selectors share a
 * part, and the declarations that reach a part fold into one nested style
 * object, ordered by specificity then source order, under media keys, then
 * `'@within'` keys, then subject conditions, then the pseudo-element.
 *
 * Values stay as written (root variables substituted): the sketch shows the
 * page as it was, and the report says which token each value snaps to.
 *
 * @module import/structure
 */
import { SHORTHANDS } from '@toned/core/core'

import type { SourceDeclaration, SourceRule } from './css.ts'
import { classes, walk, type HtmlElement, type Page } from './html.ts'
import { compileMatcher } from './match.ts'
import {
  compare,
  expandIs,
  parseSelectorList,
  planSelector,
  specificity,
  stateName,
  type ComplexSelector,
  type ContextPlan,
  type Dynamic,
  type SelectorPlan,
  type Specificity,
} from './selector.ts'
import { camel } from './values.ts'
import type { Outcome } from './vocabulary.ts'

/** The site media queries, by their written form without spaces. */
const SITE_MEDIA: Record<string, string> = {
  '(min-width:40rem)': '@sm',
  '(min-width:640px)': '@sm',
  '(min-width:48rem)': '@md',
  '(min-width:768px)': '@md',
  '(min-width:64rem)': '@lg',
  '(min-width:1024px)': '@lg',
  '(min-width:80rem)': '@xl',
  '(min-width:1280px)': '@xl',
  '(hover:hover)': '@can-hover',
}

export type MediaPlan =
  | { keys: string[]; added: Record<string, string> }
  | { reason: string }

/**
 * A brand media key for a query the site keys do not cover, read from the
 * query itself: `(max-width: 640px)` is `max-640`, a min and max width range
 * `641-980`, reduced motion `reduced-motion` and its absence `motion`, a
 * height `max-height-780`. A feature query is named for its feature:
 * `@supports (display: grid)` is `supports-display-grid`, which core toggles
 * under `@supports`.
 */
export function mediaName(query: string): string {
  const parts = query.split(/\s+and\s+/i).map((part) => {
    const feature = /^\(\s*([\w-]+)\s*:\s*([^)]+?)\s*\)$/.exec(part.trim())
    if (!feature) return part.replace(/[^\w]+/g, '-')
    const [, name, value] = feature as unknown as [string, string, string]
    const px = /^(\d+(?:\.\d+)?)px$/.exec(value)?.[1]
    if (name === 'prefers-reduced-motion' && value === 'reduce')
      return 'reduced-motion'
    if (name === 'prefers-reduced-motion' && value === 'no-preference')
      return 'motion'
    if (name === 'max-width' && px) return `max-${px}`
    if (name === 'min-width' && px) return `min-${px}`
    if (px) return `${name}-${px}`
    return `${name}-${value}`.replace(/[^\w-]+/g, '-')
  })
  const range = parts.join('-').replace(/^min-(\d+)-max-(\d+)$/, '$1-$2')
  return range.replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase()
}

/** The sketch keys for a rule's enclosing at-rules, or why it has none. */
export function mediaKeys(atRules: string[]): MediaPlan {
  const keys: string[] = []
  const added: Record<string, string> = {}
  for (const prelude of atRules) {
    const feature = /^@supports\s+(.*)$/i.exec(prelude)?.[1]?.trim()
    if (feature) {
      const name =
        `supports-${feature.replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '')}`.toLowerCase()
      keys.push(`@${name}`)
      added[name] = `supports ${feature}`
      continue
    }
    const match = /^@media\s+(.*)$/i.exec(prelude)
    if (!match) return { reason: `${prelude.split(/\s/)[0]} has no toned form` }
    const query = match[1]!.trim()
    const parts = query
      .split(/\s+and\s+/i)
      .filter((part) => !/^(only\s+)?(screen|all)$/i.test(part.trim()))
    const site = parts.map(
      (part) => SITE_MEDIA[part.replace(/\s+/g, '').toLowerCase()],
    )
    if (!query.includes(',') && site.length && site.every(Boolean))
      keys.push(...(site as string[]))
    else {
      const name = mediaName(query)
      keys.push(`@${name}`)
      added[name] = query
    }
  }
  return { keys, added }
}

export interface Applied {
  plan: SelectorPlan
  specificity: Specificity
  /** Elements in the sections that the selector's static part matches. */
  elements: Set<HtmlElement>
}

export interface PlannedRule {
  rule: SourceRule
  /** Set when the whole rule goes to the structural stylesheet. */
  reason?: string
  media: string[]
  /** Queries the site keys do not cover, by the brand key they get. */
  addedMedia: Record<string, string>
  applied: Applied[]
}

const GLOBAL_REASON: Record<string, string> = {
  keyframes: '@keyframes that no imported animation runs',
  'font-face': '@font-face is global CSS; a brand declares fonts',
}

/**
 * Whether a script may build the subject of any selector in a list: a class
 * or tag of its last compound is one a script writes.
 */
function builtByScript(
  selectors: string,
  built: ReadonlySet<string> | undefined,
): boolean {
  if (!built?.size) return false
  const bare = selectors.replace(/\([^()]*\)|\[[^\]]*\]|::?[\w-]+/g, '')
  return bare.split(',').some((selector) => {
    const subject =
      selector
        .trim()
        .split(/\s*[\s>+~]\s*/)
        .at(-1) ?? ''
    const tag = /^[a-z][\w-]*/i.exec(subject)?.[0]?.toLowerCase()
    const classes = subject.match(/\.[\w-]+/g) ?? []
    return (
      (tag !== undefined && built.has(tag)) ||
      classes.some((name) => built.has(name))
    )
  })
}

/** Plan every rule against the elements in the sections. */
export function planRules(
  rules: SourceRule[],
  dynamic: Dynamic,
  scope: HtmlElement[],
): PlannedRule[] {
  let animated: Map<HtmlElement, Set<string>> | undefined
  return rules.map((rule) => {
    const planned: PlannedRule = {
      rule,
      media: [],
      addedMedia: {},
      applied: [],
    }
    if (rule.kind !== 'style') {
      planned.reason =
        GLOBAL_REASON[rule.kind] ??
        `${rule.selector.split(/\s/)[0]} has no toned form`
      return planned
    }
    const media = mediaKeys(rule.atRules)
    if ('reason' in media) {
      planned.reason = media.reason
      return planned
    }
    planned.media = media.keys
    planned.addedMedia = media.added
    const animatedOnly = rule.declarations.every(
      (declaration) => declaration.property === 'animation-play-state',
    )
    for (const written of parseSelectorList(rule.selector))
      for (const selector of expandIs(written)) {
        const plan = planSelector(selector, dynamic, { animatedOnly })
        if (plan.structural) {
          planned.reason = plan.structural
          planned.applied = []
          return planned
        }
        const matches = compileMatcher(plan.match)
        const pseudo = plan.pseudoElement ?? ''
        planned.applied.push({
          plan,
          specificity: specificity(written),
          elements: new Set(
            scope.filter(
              (element) =>
                matches(element) &&
                (!plan.animatedOnly ||
                  (animated ??= animatedElements(rules, dynamic, scope))
                    .get(element)
                    ?.has(pseudo)),
            ),
          ),
        })
      }
    if (planned.applied.every((applied) => !applied.elements.size))
      planned.reason = builtByScript(rule.selector, dynamic.built)
        ? 'matches no element in the markup; a script builds it'
        : 'matches no element in the markup, and no script builds it: unused'
    return planned
  })
}

/**
 * The elements some rule gives an animation, with the pseudo-elements
 * (`''` for the element itself) it animates, in any state or media.
 */
function animatedElements(
  rules: SourceRule[],
  dynamic: Dynamic,
  scope: HtmlElement[],
): Map<HtmlElement, Set<string>> {
  const animated = new Map<HtmlElement, Set<string>>()
  for (const rule of rules) {
    if (rule.kind !== 'style') continue
    if (
      !rule.declarations.some(
        (declaration) =>
          (declaration.property === 'animation' ||
            declaration.property === 'animation-name') &&
          declaration.value.trim() !== 'none',
      )
    )
      continue
    for (const written of parseSelectorList(rule.selector))
      for (const selector of expandIs(written)) {
        const plan = planSelector(selector, dynamic)
        if (plan.structural) continue
        const matches = compileMatcher(plan.match)
        for (const element of scope)
          if (matches(element)) {
            const pseudos = animated.get(element) ?? new Set<string>()
            pseudos.add(plan.pseudoElement ?? '')
            animated.set(element, pseudos)
          }
      }
  }
  return animated
}

/**
 * Why a declaration goes to the structural stylesheet, if it does. An
 * `!important` one folds into its part like any other, above every normal
 * declaration (and an important inline style above it): toned has no
 * importance, so the cascade is settled here.
 */
export const structuralReason = (
  _declaration: SourceDeclaration,
  planned: PlannedRule | undefined,
) => planned?.reason

export type Rules = { [key: string]: string | Rules }

export interface SketchSection {
  name: string
  root: HtmlElement
  /** Set for the document section: the only elements it renders. */
  only?: ReadonlySet<HtmlElement>
  /** The part each styled element spreads. */
  partOf: Map<HtmlElement, string>
  styles: Record<string, Rules>
  /** Pseudo-elements with text, written as real `aria-hidden` elements. */
  generated: Map<
    HtmlElement,
    {
      before?: { part: string; text: string }
      after?: { part: string; text: string }
    }
  >
  states: Record<string, string>
  contexts: Record<string, ContextPlan>
  /** Media queries with no site key, by the brand key the sketch uses. */
  media: Record<string, string>
}

/** The declaration behind each value of a folded rules tree. */
export type Sources = WeakMap<Rules, Map<string, number>>

export interface StructureResult {
  sections: SketchSection[]
  /** Outcomes structure decides (pseudo-element text moved into markup). */
  overrides: Map<number, Outcome>
  /** Each style value's declaration, by the rules node and key holding it. */
  sources: Sources
  /** Cascade approximations and other notes for the report. */
  notes: string[]
}

type Contribution = {
  declaration: SourceDeclaration
  path: string[]
  /** Importance and origin (0 normal, 1 inline, 2 important, 3 important
   * inline), then ids, classes, types. */
  weight: [number, number, number, number]
  selector: string
}

const pascal = (text: string) => {
  const name = text
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join('')
  return /^[A-Z]/.test(name) ? name : `P${name}`
}

const byWeight = (a: Contribution, b: Contribution) =>
  a.weight[0] - b.weight[0] ||
  compare(a.weight.slice(1) as Specificity, b.weight.slice(1) as Specificity) ||
  a.declaration.id - b.declaration.id

const propertyKey = (property: string) =>
  property.startsWith('--') ? property : camel(property)

const isPseudoKey = (key: string) => key.startsWith('::')

const LONGHANDS_OF: Record<string, readonly string[]> = SHORTHANDS

/** The properties a field sets: itself and, for a shorthand, its longhands. */
const fieldsOf = (key: string): string[] => [
  key,
  ...(LONGHANDS_OF[key] ?? []).flatMap(fieldsOf),
]

const overlaps = (a: string, b: string) => {
  const fields = new Set(fieldsOf(a))
  return fieldsOf(b).some((field) => fields.has(field))
}

/** Every field a branch writes without importance, at any depth. */
const normalFieldsIn = (
  rules: Rules,
  important: WeakMap<Rules, Set<string>>,
): string[] =>
  Object.entries(rules).flatMap(([key, value]) =>
    typeof value === 'object'
      ? normalFieldsIn(value, important)
      : important.get(rules)?.has(key)
        ? []
        : [key],
  )

/**
 * Fold contributions into a part's nested rules, by weight. Toned lets the
 * later of two blocks that both apply win; the cascade lets an `!important`
 * value win wherever it is written. So a branch holding an important value
 * moves after each sibling branch that writes an overlapping property
 * without importance, and
 * the move is noted, since the branch's other values move with it.
 */
function fold(
  contributions: Contribution[],
  valueOf: (declaration: SourceDeclaration) => string,
  sources: Sources,
  note: (text: string) => void = () => {},
): Rules {
  const out: Rules = {}
  const important = new WeakMap<Rules, Set<string>>()
  const sorted = [...contributions].sort(byWeight)
  for (const contribution of sorted) {
    let node = out
    for (const key of contribution.path) {
      const next = node[key]
      node = typeof next === 'object' ? next : (node[key] = {})
    }
    const key = propertyKey(contribution.declaration.property)
    delete node[key]
    node[key] = valueOf(contribution.declaration)
    const from = sources.get(node) ?? new Map<string, number>()
    from.set(key, contribution.declaration.id)
    sources.set(node, from)
    const marked = important.get(node) ?? new Set<string>()
    if (contribution.declaration.important) marked.add(key)
    else marked.delete(key)
    important.set(node, marked)
  }
  for (const contribution of sorted) {
    if (!contribution.declaration.important) continue
    const field = propertyKey(contribution.declaration.property)
    let parent = out
    for (const key of contribution.path) {
      const branch = parent[key] as Rules
      const keys = Object.keys(parent)
      const after = keys.slice(keys.indexOf(key) + 1).filter((other) => {
        const value = parent[other]
        return typeof value === 'object'
          ? normalFieldsIn(value, important).some((f) => overlaps(f, field))
          : false
      })
      if (after.length) {
        delete parent[key]
        parent[key] = branch
        note(
          `\`${key}\` moved after \`${after.join('`, `')}\` so its !important ${contribution.declaration.property} wins`,
        )
      }
      parent = branch
    }
  }
  return out
}

/** A quoted CSS string's text, or undefined for anything else. */
export function cssString(value: string): string | undefined {
  const match = /^(['"])(.*)\1$/s.exec(value.trim())
  if (!match) return undefined
  return match[2]!
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/\\(.)/g, '$1')
}

/** Fold the planned rules and inline styles into one sketch per section. */
export function buildSections(
  page: Page,
  planned: PlannedRule[],
  inline: Map<HtmlElement, SourceDeclaration[]>,
  valueOf: (declaration: SourceDeclaration) => string,
  /** Root variables: substituted where the page reads them, never set. */
  rootDeclarations: ReadonlySet<number> = new Set(),
): StructureResult {
  const overrides = new Map<number, Outcome>()
  const notes: string[] = []
  const sources: Sources = new WeakMap()
  const live = planned.filter((rule) => !rule.reason)

  const sections = page.sections.map((section): SketchSection => {
    const sketch: SketchSection = {
      name: section.name,
      root: section.element,
      ...(section.elements && { only: new Set(section.elements) }),
      partOf: new Map(),
      styles: {},
      generated: new Map(),
      states: {},
      contexts: {},
      media: {},
    }
    const elements = section.elements ?? [...walk(section.element)]
    const contributionsOf = new Map<HtmlElement, Contribution[]>()
    const signatureOf = new Map<HtmlElement, string>()
    // Contexts found by position: their provider match and their readers.
    const placed = new Map<
      string,
      { match: string; readers: Set<HtmlElement> }
    >()

    for (const element of elements) {
      const contributions: Contribution[] = []
      const signature: string[] = []
      for (const rule of live) {
        rule.applied.forEach((applied, index) => {
          if (!applied.elements.has(element)) return
          signature.push(`${rule.rule.id}/${index}`)
          const { plan } = applied
          Object.assign(sketch.states, plan.states)
          for (const [name, context] of Object.entries(plan.contexts)) {
            const known = (sketch.contexts[name] ??= {})
            if (context.match) {
              const entry = placed.get(name) ?? {
                match: context.match,
                readers: new Set(),
              }
              entry.readers.add(element)
              placed.set(name, entry)
            }
            if (context.root) known.root = context.root
            if (context.states)
              known.states = [
                ...new Set([...(known.states ?? []), ...context.states]),
              ]
          }
          Object.assign(sketch.media, rule.addedMedia)
          const pseudo = plan.pseudoElement
            ? `::${plan.pseudoElement.replace(/^:+/, '')}`
            : undefined
          const path = [
            ...rule.media,
            ...plan.within,
            ...plan.conditions,
            ...(pseudo ? [pseudo] : []),
          ]
          for (const declaration of rule.rule.declarations) {
            if (rootDeclarations.has(declaration.id)) continue
            contributions.push({
              declaration,
              path,
              weight: [declaration.important ? 2 : 0, ...applied.specificity],
              selector: plan.selector.text,
            })
          }
        })
      }
      const own = inline.get(element)
      if (own?.length) {
        signature.push(`inline/${element.id}`)
        for (const declaration of own)
          contributions.push({
            declaration,
            path: [],
            weight: [declaration.important ? 3 : 1, 0, 0, 0],
            selector: 'style attribute',
          })
      }
      contributionsOf.set(element, contributions)
      signatureOf.set(element, signature.join(' '))
    }

    // Context providers carry `$context`, so they need a part.
    const providers = new Map<HtmlElement, string[]>()
    for (const [name, context] of Object.entries(sketch.contexts)) {
      if (context.root) continue
      const position = placed.get(name)
      const atPosition = position && compileMatcher(position.match)
      const readers = position ? [...position.readers] : []
      for (const element of elements) {
        if (atPosition) {
          // At its position, and holding one of its readers.
          if (
            !atPosition(element) ||
            !readers.some((reader) => holds(element, reader))
          )
            continue
        } else if (!classes(element).map(stateName).includes(name)) continue
        providers.set(element, [...(providers.get(element) ?? []), name])
        signatureOf.set(
          element,
          `${signatureOf.get(element)} context/${name}`.trim(),
        )
      }
    }

    // Name the parts: the section root is Root; the rest by class or tag.
    const nameOf = new Map<string, string>()
    const used = new Set<string>()
    const unique = (base: string) => {
      let name = base
      for (let n = 2; used.has(name); n++) name = `${base}${n}`
      used.add(name)
      return name
    }
    for (const element of elements) {
      const signature = signatureOf.get(element)!
      const root = element === section.element
      if (!signature && !root) continue
      const key = root && !section.elements ? `root ${signature}` : signature
      let name = nameOf.get(key)
      if (!name) {
        name = unique(
          section.elements
            ? pascal(element.tag)
            : root
              ? 'Root'
              : pascal(classes(element)[0] ?? element.tag),
        )
        nameOf.set(key, name)
        sketch.styles[name] = {}
        sketch.styles[name] = partStyles(
          element,
          name,
          contributionsOf.get(element)!,
        )
        for (const context of providers.get(element) ?? []) {
          const own = sketch.styles[name]!
          sketch.styles[name] = { $context: context, ...own }
          const from = sources.get(own)
          if (from) sources.set(sketch.styles[name]!, from)
        }
      }
      sketch.partOf.set(element, name)
    }

    function partStyles(
      element: HtmlElement,
      part: string,
      contributions: Contribution[],
    ): Rules {
      noteDeadConditions(part, contributions)
      const keep: Contribution[] = []
      const byPseudo = new Map<string, Contribution[]>()
      for (const contribution of contributions) {
        const last = contribution.path.at(-1)
        if (last && isPseudoKey(last) && /^::(before|after)$/.test(last))
          byPseudo.set(last, [...(byPseudo.get(last) ?? []), contribution])
        else keep.push(contribution)
      }
      for (const [pseudo, group] of byPseudo) {
        const text = generatedText(group)
        if (text === undefined) {
          keep.push(...group)
          continue
        }
        const side = pseudo === '::before' ? 'before' : 'after'
        const name = unique(`${part}${side === 'before' ? 'Before' : 'After'}`)
        sketch.styles[name] = fold(
          group
            .filter((c) => c.declaration.property !== 'content')
            .map((c) => ({ ...c, path: c.path.slice(0, -1) })),
          valueOf,
          sources,
        )
        for (const c of group)
          if (c.declaration.property === 'content')
            overrides.set(c.declaration.id, {
              kind: 'raw',
              reason: 'pseudo-element text, written as an aria-hidden element',
            })
        const generated = sketch.generated.get(element) ?? {}
        generated[side] = { part: name, text }
        sketch.generated.set(element, generated)
      }
      return fold(keep, valueOf, sources, (text) =>
        notes.push(`${part}: ${text}`),
      )
    }

    return sketch
  })

  /** A pseudo-element's constant text, when it can be a real element. */
  function generatedText(group: Contribution[]): string | undefined {
    if (
      group.some((c) =>
        c.path
          .slice(0, -1)
          .some((key) => !key.startsWith('@') || key.startsWith('@within')),
      )
    )
      return undefined
    const texts = group
      .filter((c) => c.declaration.property === 'content')
      .map((c) => cssString(valueOf(c.declaration)))
    if (!texts.length || texts.some((text) => !text)) return undefined
    return new Set(texts).size === 1 ? texts[0] : undefined
  }

  /**
   * A conditional declaration that an unconditional one beats in the source
   * (same property, higher specificity or later) is dead in the page but
   * wins in the sketch, where conditions nest. Listed, not hidden.
   */
  function noteDeadConditions(part: string, contributions: Contribution[]) {
    const base = contributions.filter((c) => !c.path.length)
    for (const c of contributions) {
      if (
        !c.path.some((key) => key.startsWith(':') || key.startsWith('@within'))
      )
        continue
      if (c.path.some(isPseudoKey)) continue
      const winner = base.find(
        (b) =>
          b.declaration.property === c.declaration.property &&
          byWeight(b, c) > 0,
      )
      if (winner)
        notes.push(
          `${part}: \`${c.selector}\` ${c.declaration.property} is overridden in the source by \`${winner.selector}\`; nested in the sketch, it wins`,
        )
    }
  }

  return { sections, overrides, sources, notes }
}

/**
 * A structural selector, rewritten for the imported markup: state classes
 * become the data attributes the effects set, and the first compound is
 * anchored to the imported sections unless it is the document.
 */
export function structuralSelector(
  selector: ComplexSelector,
  dynamic: Dynamic,
  className: (name: string) => string = (name) => name,
): string {
  // A class inside :is(), :not(), :has() or :where() is renamed as written.
  const nested = (text: string) =>
    text.replace(/\.(-?[_a-zA-Z][\w-]*)/g, (whole, name: string) =>
      dynamic.stateClasses.has(name) ? whole : `.${className(name)}`,
    )
  const text = selector.compounds.map((compound, index) => {
    const simples = compound.simples.map((simple) =>
      simple.kind === 'class'
        ? dynamic.stateClasses.has(simple.name)
          ? `[data-${stateName(simple.name)}]`
          : `.${className(simple.name)}`
        : simple.kind === 'pseudo-class' &&
            ['is', 'not', 'has', 'where'].includes(simple.name)
          ? nested(simple.text)
          : simple.text,
    )
    const documentLevel = compound.simples.every(
      (simple) =>
        (simple.kind === 'type' && ['html', 'body'].includes(simple.name)) ||
        (simple.kind === 'pseudo-class' && simple.name === 'root') ||
        (simple.kind === 'class' && dynamic.documentClasses.has(simple.name)) ||
        simple.kind === 'universal',
    )
    const anchor =
      index === 0 && !documentLevel
        ? ':where([data-toned-import], [data-toned-import] *)'
        : ''
    const joined = simples.join('')
    const combinator =
      index === 0 || !compound.combinator
        ? ''
        : compound.combinator === ' '
          ? ' '
          : ` ${compound.combinator} `
    // An anchor goes before any pseudo-element.
    const at = joined.search(/::|:(before|after)\b/)
    const body =
      at >= 0
        ? `${joined.slice(0, at)}${anchor}${joined.slice(at)}`
        : `${joined}${anchor}`
    return `${combinator}${body}`
  })
  return text.join('')
}

/** Whether `ancestor` holds `element` below it. */
function holds(ancestor: HtmlElement, element: HtmlElement): boolean {
  for (let node = element.parent; node; node = node.parent)
    if (node === ancestor) return true
  return false
}
