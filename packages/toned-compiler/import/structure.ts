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
import { parseFragment } from 'parse5'
import type { DefaultTreeAdapterTypes as T } from 'parse5'

import type { SourceDeclaration, SourceRule } from './css.ts'
import { attr, classes, walk, type HtmlElement, type Page } from './html.ts'
import { compileMatcher } from './match.ts'
import {
  compare,
  expandIs,
  parseSelectorList,
  planSelector,
  specificity,
  stateName,
  type BuiltPlaces,
  type ComplexSelector,
  type Compound,
  type ContextPlan,
  type Dynamic,
  type SelectorPlan,
  type SiblingCheck,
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

/** Why a rule that matches no markup element is kept: a script builds its subject. */
/** A rule nothing on the page can match: the report lists it, the sheet leaves it out. */
export const UNUSED =
  'matches no element in the markup, and no script builds it: unused'

export const SCRIPT_BUILT =
  'matches no element in the markup; a script builds it'

/**
 * A bare rule for a class no markup carries, which the page uses elsewhere
 * only as a state of some part (`.card.sw`). The script adds the class to that
 * part, so the bare rule reaches it by its name alone: a clash with a rule
 * written for something else (`.sw`, a switch nothing draws). The sheet leaves
 * it out and the report lists it, as it does an unused rule.
 */
const STATE_CLASH = (state: string, owners: Iterable<string>) =>
  `no markup carries .${state}; a script adds it only as the state of ${[
    ...owners,
  ]
    .map((owner) => `.${owner}`)
    .join(', ')}, which this rule does not name: a name clash, left out`

/** Whether the sheet leaves a rule with this reason out. */
export const leftOut = (reason: string | undefined) =>
  reason === UNUSED || (reason ?? '').endsWith(' a name clash, left out')

/** Whether markup a script builds carries a class. */
const buildsClass = (dynamic: Dynamic, name: string) =>
  !dynamic.placed ||
  dynamic.placed.fragments.some((place) =>
    fragmentElements(place.html).some((element) =>
      classes(element).includes(name),
    ),
  )

/**
 * The state classes no markup carries that some selector puts beside a class
 * of the page's own, with those classes: `.card.sw` gives `sw` → `{card}`.
 */
function stateOwners(
  rules: readonly SourceRule[],
  dynamic: Dynamic,
): Map<string, Set<string>> {
  const owners = new Map<string, Set<string>>()
  const scripted = (name: string) =>
    dynamic.stateClasses.has(name) && !dynamic.markupStates?.has(name)
  for (const rule of rules) {
    if (rule.kind !== 'style') continue
    for (const written of parseSelectorList(rule.selector))
      for (const selector of expandIs(written))
        for (const compound of selector.compounds) {
          const names = compound.simples
            .filter((simple) => simple.kind === 'class')
            .map((simple) => simple.name)
          const own = names.filter((name) => !scripted(name))
          if (!own.length) continue
          for (const name of names)
            if (scripted(name)) {
              const set = owners.get(name) ?? new Set<string>()
              for (const owner of own) set.add(owner)
              owners.set(name, set)
            }
        }
  }
  return owners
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

/**
 * Whether an element a script builds can be the subject of a selector in a
 * list: its tag, when it names one, and every class of the subject compound
 * are ones a script writes. A subject with an id is markup's. A subject that
 * names nothing counts when a combinator places it in a context.
 */
export function scriptBuildsSubject(
  selectors: string,
  built: ReadonlySet<string> | undefined,
): boolean {
  if (!built?.size) return false
  return parseSelectorList(selectors)
    .flatMap(expandIs)
    .some((selector) => {
      const subject = selector.compounds.at(-1)
      if (!subject) return false
      let named = false
      for (const simple of subject.simples) {
        if (simple.kind === 'id') return false
        if (simple.kind === 'type' || simple.kind === 'class') {
          if (
            !built.has(
              simple.kind === 'class'
                ? `.${simple.name}`
                : simple.name.toLowerCase(),
            )
          )
            return false
          named = true
        }
      }
      return named || selector.compounds.length > 1
    })
}

/**
 * More elements than this, a fragment's own times its containers, and the
 * fragment is checked as if it could go anywhere.
 */
const PLACED_ELEMENTS = 4096

type Fragment = { elements: HtmlElement[]; anchored: boolean }

/** Markup's elements, its top elements children of `parent`. */
const fragmentElements = (html: string, parent?: HtmlElement) => {
  const elements: HtmlElement[] = []
  const convert = (node: T.ChildNode, up?: HtmlElement) => {
    if (!('tagName' in node)) return
    const element: HtmlElement = {
      type: 'element',
      id: -1,
      tag: node.tagName,
      attrs: node.attrs.map((a) => [a.name, a.value]),
      children: [],
      parent: up,
      line: 0,
    }
    elements.push(element)
    for (const child of node.childNodes) convert(child, element)
  }
  for (const node of parseFragment(html).childNodes) convert(node, parent)
  return elements
}

/** Whether a selector names a class a script may add at runtime. */
const namesAddedClass = (selectors: string | undefined, added: Added) =>
  !!selectors &&
  parseSelectorList(selectors).some((selector) =>
    selector.compounds.some((compound) =>
      compound.simples.some(
        (simple) => simple.kind === 'class' && added.page.has(simple.name),
      ),
    ),
  )

/**
 * The classes a script may add at runtime: to the page's elements, and to
 * the elements it builds (`id` -1).
 */
type Added = { page: ReadonlySet<string>; built: ReadonlySet<string> }

const addedOf = new WeakMap<BuiltPlaces, Added>()

/**
 * The classes a script may add. One it adds only to elements it selects
 * reaches a built element only if some built element can be what a selector
 * selects; one written any other way, or a state, may reach any.
 */
function addedClasses(places: BuiltPlaces, dynamic: Dynamic): Added {
  const known = addedOf.get(places)
  if (known) return known
  const page = new Set([
    ...places.anyClasses,
    ...dynamic.stateClasses,
    ...places.selectedClasses.keys(),
  ])
  const built = new Set([
    ...places.anyClasses,
    ...[...dynamic.stateClasses].filter(
      (name) => !places.selectedClasses.has(name),
    ),
  ])
  const elements = places.fragments.flatMap((place) =>
    fragmentElements(place.html),
  )
  const any = { page, built }
  for (const [name, selectors] of places.selectedClasses) {
    if (built.has(name)) continue
    const subjects = [...selectors].flatMap((selector) =>
      parseSelectorList(selector)
        .flatMap(expandIs)
        .flatMap((complex) => complex.compounds.at(-1) ?? []),
    )
    if (
      subjects.some((subject) =>
        elements.some((element) => mayMatch(element, subject, any)),
      )
    )
      built.add(name)
  }
  addedOf.set(places, any)
  return any
}

const fragmentsOf = new WeakMap<BuiltPlaces, Fragment[]>()

/**
 * Each built fragment's elements, in every place the script puts it. A
 * container selector that matches nothing in the page, and names no class a
 * script may add, places its fragment nowhere: there is no element to insert
 * it into. A `<script>` or `<style>` a script builds carries nothing a style
 * rule could match.
 */
function placedFragments(
  places: BuiltPlaces,
  root: HtmlElement,
  anyClasses: Added,
): Fragment[] {
  const known = fragmentsOf.get(places)
  if (known) return known
  const page = [...walk(root)]
  const styled = (element: HtmlElement) =>
    element.tag !== 'script' && element.tag !== 'style'
  const fragments = places.fragments.map((place): Fragment => {
    const matches = place.into ? compileMatcher(place.into) : undefined
    const containers = matches
      ? [
          ...new Set(
            page
              .filter(matches)
              .flatMap((element) =>
                place.beside
                  ? element.parent
                    ? [element.parent]
                    : []
                  : [element],
              ),
          ),
        ]
      : []
    if (
      matches &&
      !containers.length &&
      !namesAddedClass(place.into, anyClasses)
    )
      return { elements: [], anchored: true }
    const own = fragmentElements(place.html).filter(styled)
    if (!containers.length || own.length * containers.length > PLACED_ELEMENTS)
      return { elements: own, anchored: false }
    return {
      elements: containers
        .flatMap((container) => fragmentElements(place.html, container))
        .filter(styled),
      anchored: true,
    }
  })
  fragmentsOf.set(places, fragments)
  return fragments
}

/**
 * The elements a script builds where the import knows their place, each a
 * child of the page element the script puts it in.
 */
export function anchoredBuilt(
  dynamic: Dynamic,
  root: HtmlElement,
): HtmlElement[] {
  const places = dynamic.placed
  if (!places) return []
  const anyClasses = addedClasses(places, dynamic)
  return placedFragments(places, root, anyClasses).flatMap((fragment) =>
    fragment.anchored ? fragment.elements : [],
  )
}

/**
 * The `<tag>` of each element without a class a script builds where the
 * import cannot follow: a part for its tag would reach it too.
 */
export function looseBuiltTags(
  dynamic: Dynamic,
  root: HtmlElement,
): Set<string> {
  const places = dynamic.placed
  if (!places) return new Set()
  const anyClasses = addedClasses(places, dynamic)
  return new Set(
    placedFragments(places, root, anyClasses).flatMap((fragment) =>
      fragment.anchored
        ? []
        : fragment.elements
            .filter((element) => !attr(element, 'class'))
            .map((element) => `<${element.tag}>`),
    ),
  )
}

/** A built element that is a part: its class value, and the copy it is. */
export interface BuiltCopy {
  /** The whole class value the script writes, which names its part. */
  key: string
  /** The context value that sets this copy apart, if any. */
  value?: string
  /** The rules (`rule/selector`) every copy of the key matches. */
  base: ReadonlySet<string>
}

export interface BuiltPlan {
  copies: Map<HtmlElement, BuiltCopy>
  /** The `built-<key>=<value>` contexts each page element provides. */
  providers: Map<HtmlElement, string[]>
  /** Each key's context values. */
  values: Map<string, string[]>
}

/** The page element a built element sits in. */
const containerOf = (element: HtmlElement) => {
  let up = element.parent
  while (up && up.id === -1) up = up.parent
  return up
}

/**
 * What a built part reads from one selector of a rule: the rule and the
 * selector's toned form. Copies a list matches through different selectors
 * (`img, video`) read the rule alike.
 */
const appliedEntry = (rule: PlannedRule, index: number) => {
  const { plan, specificity } = rule.applied[index]!
  return `${rule.rule.id}/${JSON.stringify([
    plan.within,
    plan.conditions,
    plan.pseudoElement,
    plan.pseudoState,
    specificity,
  ])}`
}

/** The context a key's copies read: `built-<key>`. */
export const builtContext = (key: string) =>
  `built-${key.replace(/[^\w-]+/g, '-')}`

/**
 * How the copies of each built part differ. Copies that match the same rules
 * share the part as they are; a copy that matches more reads those rules
 * under a context the page element holding it provides. A key is refused
 * (returned in `refused`) when a copy's place would provide another copy's
 * value too, or when it sits in no element of the markup's sections.
 */
export function planBuilt(
  planned: PlannedRule[],
  parted: ReadonlyMap<HtmlElement, string>,
  markup: ReadonlySet<HtmlElement>,
): { plan: BuiltPlan; refused: Set<string> } {
  const applied = new Map<HtmlElement, string[]>()
  for (const rule of planned) {
    if (rule.reason) continue
    rule.applied.forEach((entry, index) => {
      for (const element of entry.elements)
        if (parted.has(element))
          applied.set(element, [
            ...(applied.get(element) ?? []),
            appliedEntry(rule, index),
          ])
    })
  }
  const byKey = new Map<string, HtmlElement[]>()
  for (const [element, key] of parted)
    byKey.set(key, [...(byKey.get(key) ?? []), element])
  const plan: BuiltPlan = {
    copies: new Map(),
    providers: new Map(),
    values: new Map(),
  }
  const refused = new Set<string>()
  for (const [key, copies] of byKey) {
    // An element no rule styles needs no part: its class stays as written.
    if (!copies.some((copy) => applied.has(copy))) {
      refused.add(key)
      continue
    }
    const base = new Set(applied.get(copies[0]!) ?? [])
    for (const copy of copies.slice(1)) {
      const own = new Set(applied.get(copy) ?? [])
      for (const entry of base) if (!own.has(entry)) base.delete(entry)
    }
    const valueOf = new Map<string, string>()
    const copyValue = new Map<HtmlElement, string | undefined>()
    for (const copy of copies) {
      const extra = (applied.get(copy) ?? [])
        .filter((entry) => !base.has(entry))
        .join(' ')
      if (!extra) {
        copyValue.set(copy, undefined)
        continue
      }
      if (!valueOf.has(extra)) valueOf.set(extra, `v${valueOf.size + 1}`)
      copyValue.set(copy, valueOf.get(extra))
    }
    const containers = new Map<HtmlElement, string | undefined>()
    let ok = true
    for (const copy of copies) {
      const container = containerOf(copy)
      if (!container || !markup.has(container)) {
        ok = false
        break
      }
      const value = copyValue.get(copy)
      if (containers.has(container) && containers.get(container) !== value) {
        ok = false
        break
      }
      containers.set(container, value)
    }
    // A copy reads every value an element around it provides.
    if (ok && valueOf.size)
      for (const copy of copies) {
        const own = copyValue.get(copy)
        for (const [container, value] of containers)
          if (
            value !== undefined &&
            value !== own &&
            (container === containerOf(copy) || holds(container, copy))
          )
            ok = false
      }
    if (!ok) {
      refused.add(key)
      continue
    }
    for (const copy of copies)
      plan.copies.set(copy, { key, value: copyValue.get(copy), base })
    if (!valueOf.size) continue
    plan.values.set(key, [...valueOf.values()])
    for (const [container, value] of containers)
      if (value !== undefined)
        plan.providers.set(container, [
          ...(plan.providers.get(container) ?? []),
          `${builtContext(key)}=${value}`,
        ])
  }
  return { plan, refused }
}

/**
 * Whether a compound can match an element whatever happens at runtime: only
 * its tag, id and the classes no script writes decide.
 */
const mayMatch = (
  element: HtmlElement,
  compound: Compound,
  anyClasses: Added,
) =>
  compound.simples.every((simple) =>
    simple.kind === 'type'
      ? element.tag === simple.name.toLowerCase()
      : simple.kind === 'class'
        ? (element.id === -1 ? anyClasses.built : anyClasses.page).has(
            simple.name,
          ) || classes(element).includes(simple.name)
        : simple.kind === 'id'
          ? attr(element, 'id') === simple.name
          : true,
  )

const mayMatchFrom = (
  element: HtmlElement,
  compounds: Compound[],
  index: number,
  anyClasses: Added,
): boolean => {
  if (!mayMatch(element, compounds[index]!, anyClasses)) return false
  return mayMatchAbove(element, compounds, index, anyClasses)
}

/**
 * Whether what comes before `compounds[index]` can hold for `element`. A
 * sibling compound is any element of the same parent, so it is passed over
 * and what comes before it is checked from the shared parent.
 */
const mayMatchAbove = (
  element: HtmlElement,
  compounds: Compound[],
  index: number,
  anyClasses: Added,
): boolean => {
  if (index === 0) return true
  const combinator = compounds[index]!.combinator
  if (combinator === '+' || combinator === '~')
    return mayMatchAbove(element, compounds, index - 1, anyClasses)
  if (combinator === '>')
    return (
      !!element.parent &&
      mayMatchFrom(element.parent, compounds, index - 1, anyClasses)
    )
  for (let up = element.parent; up; up = up.parent)
    if (mayMatchFrom(up, compounds, index - 1, anyClasses)) return true
  return false
}

/**
 * Whether an element a script builds can be the subject of a selector in a
 * list, where the script puts it. Markup the import cannot place is checked
 * by the subject alone, as {@link scriptBuildsSubject} does, but against each
 * built element's own tag and classes. A sibling in the selector may be any
 * element of the same parent.
 */
export function builtCanMatch(
  selectors: string,
  dynamic: Dynamic,
  root: HtmlElement,
  /** Built elements that are parts: their rules are theirs, not the layer's. */
  parted: ReadonlySet<HtmlElement> = new Set(),
  /**
   * The page's rules, when the rule only pauses or plays animations: then a
   * built element counts only if a rule or a script may animate it.
   */
  animatedBy?: readonly SourceRule[],
  /** Whether the rule sets `display`, and so may show an element the browser hides. */
  shows = true,
): boolean {
  const places = dynamic.placed
  if (!places) return scriptBuildsSubject(selectors, dynamic.built)
  const anyClasses = addedClasses(places, dynamic)
  const fragments = placedFragments(places, root, anyClasses)
  const matching = (text: string, element: HtmlElement, anchored: boolean) =>
    parseSelectorList(text)
      .flatMap(expandIs)
      .some((selector) => {
        const compounds = selector.compounds
        const subject = compounds.at(-1)
        if (!subject) return false
        const named = subject.simples.some(
          (simple) => simple.kind === 'type' || simple.kind === 'class',
        )
        if (!named && compounds.length === 1) return false
        return anchored
          ? mayMatchFrom(element, compounds, compounds.length - 1, anyClasses)
          : mayMatch(element, subject, anyClasses)
      })
  const animations = animatedBy?.filter(
    (rule) =>
      rule.kind === 'style' &&
      rule.declarations.some(
        (declaration) =>
          (declaration.property === 'animation' ||
            declaration.property === 'animation-name') &&
          declaration.value.trim() !== 'none',
      ),
  )
  const mayAnimate = (element: HtmlElement, anchored: boolean) =>
    !animations ||
    dynamic.animatesBuilt ||
    animations.some((rule) => matching(rule.selector, element, anchored))
  return fragments.some((fragment) =>
    fragment.elements.some(
      (element) =>
        !parted.has(element) &&
        (shows || !UNRENDERED.has(element.tag)) &&
        matching(selectors, element, fragment.anchored) &&
        mayAnimate(element, fragment.anchored),
    ),
  )
}

/**
 * Tags the browser renders no box for: its own sheet hides them
 * (`display: none`), and `<source>` and `<track>` belong in a media element,
 * whose children it does not render. A rule reaches one only by setting
 * `display`.
 */
export const setsDisplay = (rule: SourceRule) =>
  rule.kind !== 'style' ||
  rule.declarations.some((declaration) => declaration.property === 'display')

const UNRENDERED = new Set([
  'area',
  'base',
  'datalist',
  'head',
  'link',
  'meta',
  'noembed',
  'noframes',
  'param',
  'rp',
  'source',
  'template',
  'title',
  'track',
])

/**
 * Plan every rule against the elements in the sections. With the page's
 * `root`, a rule that matches no markup element counts as built only when an
 * element a script builds can match it where the script puts it.
 */
export function planRules(
  rules: SourceRule[],
  dynamic: Dynamic,
  scope: HtmlElement[],
  root?: HtmlElement,
  parted?: ReadonlySet<HtmlElement>,
): PlannedRule[] {
  let animated: Map<HtmlElement, Set<string>> | undefined
  const covered = documentStopCovers(rules)
  const owners = stateOwners(rules, dynamic)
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
    // A stop the page's own `*` stop already makes is the document's
    // reducedMotion (see index.ts), not a style of each part.
    const animatedOnly =
      rule.declarations.every(readsOnlyAnimations) &&
      !(rule.declarations.every(stopsAnimation) && covered(rule))
    for (const written of parseSelectorList(rule.selector))
      for (const selector of expandIs(written)) {
        const plan = planSelector(selector, dynamic, { animatedOnly })
        if (plan.structural) {
          const state = /^no markup carries \.([\w-]+);/.exec(
            plan.structural,
          )?.[1]
          const clash =
            state && !buildsClass(dynamic, state)
              ? owners.get(state)
              : undefined
          planned.reason = clash ? STATE_CLASH(state!, clash) : plan.structural
          planned.applied = []
          return planned
        }
        const broken = plan.siblings && siblingBreak(plan.siblings, scope)
        if (broken) {
          planned.reason = broken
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
      planned.reason = (
        root && dynamic.placed
          ? builtCanMatch(
              rule.selector,
              dynamic,
              root,
              parted,
              animatedOnly ? rules : undefined,
              setsDisplay(rule),
            )
          : builtByScript(rule.selector, dynamic.built)
      )
        ? SCRIPT_BUILT
        : UNUSED
    return planned
  })
}

/**
 * Whether a declaration changes only an element's animation: pausing it
 * (`animation-play-state`) or stopping it (`animation: none`). On an element
 * nothing animates it does nothing.
 */
const readsOnlyAnimations = (declaration: {
  property: string
  value: string
}) =>
  declaration.property === 'animation-play-state' || stopsAnimation(declaration)

/** `animation: none` or `animation-name: none`. */
const stopsAnimation = (declaration: { property: string; value: string }) =>
  (declaration.property === 'animation' ||
    declaration.property === 'animation-name') &&
  declaration.value.trim() === 'none'

const REDUCED_MOTION = /prefers-reduced-motion:\s*reduce/
/** A selector's pseudo-element, `::before` for `:before`, or `''`. */
const pseudoElementOf = (selector: string) => {
  const pseudo = /::?(before|after)$/.exec(selector)?.[1]
  return pseudo ? `::${pseudo}` : ''
}

/**
 * Whether the page's own reduced-motion stop on everything (`*`, and
 * `*::before`, `*::after` for pseudo-elements) already stops what a rule
 * reaches, for each of its selectors.
 */
export function documentStopCovers(
  rules: readonly SourceRule[],
): (rule: SourceRule) => boolean {
  const stopped = new Set<string>()
  for (const rule of rules)
    if (
      rule.kind === 'style' &&
      rule.atRules.some((at) => REDUCED_MOTION.test(at)) &&
      rule.declarations.some(stopsAnimation)
    )
      for (const written of rule.selector.split(',')) {
        const selector = written.trim()
        if (selector.replace(/::?(before|after)$/, '') === '*')
          stopped.add(pseudoElementOf(selector))
      }
  return (rule) =>
    rule.kind === 'style' &&
    rule.atRules.some((at) => REDUCED_MOTION.test(at)) &&
    rule.selector
      .split(',')
      .every((selector) => stopped.has(pseudoElementOf(selector.trim())))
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
  /**
   * Variant axes, by name: elements that differ only by the custom properties
   * their style attributes set share a part, and each property is an axis of
   * the section's stylesheet whose values set it on that part.
   */
  variants: Record<
    string,
    { part: string; property: string; values: Record<string, Rules> }
  >
  /** The axis values each such element's own provider passes. */
  variantOf: Map<HtmlElement, Record<string, string>>
  /**
   * Set for the section of the elements scripts build: the part of each
   * class value a script writes. It renders no markup of its own.
   */
  built?: Record<string, string>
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

/** The pseudo-element a contribution styles, if any. */
const pseudoOf = (contribution: Contribution) =>
  contribution.path.find(isPseudoKey)

/** Whether `a` wins over `b` where both apply: same element, same field. */
const beats = (a: Contribution, b: Contribution) =>
  pseudoOf(a) === pseudoOf(b) &&
  overlaps(
    propertyKey(a.declaration.property),
    propertyKey(b.declaration.property),
  ) &&
  byWeight(a, b) > 0

/**
 * Whether `d` always beats `c`: it applies wherever `c` does (same element,
 * no condition `c` lacks), sets every field `c` sets, and weighs more. A
 * longhand split from a shorthand stands for its group, which sets all of it
 * (`font: 500 1rem/1 Inter` resets the variant too).
 */
const covers = (d: Contribution, c: Contribution) => {
  if (d === c || pseudoOf(d) !== pseudoOf(c) || byWeight(d, c) <= 0)
    return false
  if (!d.path.every((key) => c.path.includes(key))) return false
  const split = d.declaration.splitFrom
  if (split && split.group === c.declaration.splitFrom?.group) return false
  const written = split?.property ?? d.declaration.property
  const fields = new Set(fieldsOf(propertyKey(written)))
  return fieldsOf(propertyKey(c.declaration.property)).every((field) =>
    fields.has(field),
  )
}

/** Rounds of re-nesting before the order stands as folded. */
const ORDER_ROUNDS = 4

/**
 * Fold contributions into a part's nested rules, by weight. Toned lets the
 * later of two blocks that both apply win; in the cascade the heavier
 * declaration wins wherever it is written (an `!important` one above all).
 * A branch's place is set by its lightest write, so after folding each
 * branch is checked against the siblings after it: see {@link orderBranches}.
 */
function fold(
  contributions: Contribution[],
  valueOf: (declaration: SourceDeclaration) => string,
  sources: Sources,
  note: (text: string) => void = () => {},
): Rules {
  let current = [...contributions].sort(byWeight)
  for (let round = 1; ; round++) {
    const out: Rules = {}
    for (const contribution of current) {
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
    }
    const renested = orderBranches(out, current, note, round < ORDER_ROUNDS)
    if (!renested) return out
    current = renested
  }
}

/**
 * Put each branch after the siblings it must beat. A branch holding a write
 * that beats a later sibling moves after it, when nothing in those siblings
 * beats the branch; the move is noted, since its other values move with it.
 * When both must win somewhere, each winning compound that also reads the
 * sibling's key nests under that key instead, where writes follow their
 * weight. Returns the contributions with new paths, or nothing when the
 * order stands. What neither fixes is noted.
 */
function orderBranches(
  out: Rules,
  contributions: Contribution[],
  note: (text: string) => void,
  renest: boolean,
): Contribution[] | undefined {
  const paths = new Map<Contribution, string[]>()
  const visit = (node: Rules, depth: number, inside: Contribution[]) => {
    const branches = () =>
      Object.keys(node).filter((key) => typeof node[key] === 'object')
    const holds = (key: string) =>
      inside.filter((c) => c.path.length > depth && c.path[depth] === key)
    for (const key of branches()) {
      const keys = branches()
      const later = keys.slice(keys.indexOf(key) + 1)
      const mine = holds(key)
      const ahead = later.filter((other) =>
        holds(other).some((b) => mine.some((a) => beats(a, b))),
      )
      if (!ahead.length) continue
      const behind = later.filter((other) =>
        holds(other).some((b) => mine.some((a) => beats(b, a))),
      )
      const winner = mine.find((a) =>
        ahead.some((other) => holds(other).some((b) => beats(a, b))),
      )!
      const property = `${winner.declaration.important ? '!important ' : ''}${winner.declaration.property}`
      if (!behind.length) {
        const branch = node[key]!
        delete node[key]
        node[key] = branch
        note(
          `\`${key}\` moved after \`${ahead.join('`, `')}\` so its ${property} wins`,
        )
        continue
      }
      for (const other of ahead)
        for (const a of mine) {
          if (paths.has(a) || !holds(other).some((b) => beats(a, b))) continue
          const at = a.path.indexOf(other, depth + 1)
          if (at < 0 || !renest) {
            note(
              `\`${key}\` and \`${other}\` each hold a ${a.declaration.property} the other must lose to; the sketch order decides it`,
            )
            continue
          }
          paths.set(a, [
            ...a.path.slice(0, depth),
            other,
            ...a.path.slice(depth).filter((_, i) => i !== at - depth),
          ])
        }
    }
    for (const key of branches())
      visit(node[key] as Rules, depth + 1, holds(key))
  }
  visit(out, 0, contributions)
  if (!paths.size) return undefined
  return contributions.map((c) => {
    const path = paths.get(c)
    return path ? { ...c, path } : c
  })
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

/** A style attribute's declaration, as the heaviest normal write. */
const fromAttribute = (declaration: SourceDeclaration): Contribution => ({
  declaration,
  path: [],
  weight: [declaration.important ? 3 : 1, 0, 0, 0],
  selector: 'style attribute',
})

/** The variant axis a custom property becomes: `--hue-a` is `hueA`. */
export const axisName = (property: string) =>
  property
    .replace(/^--/, '')
    .replace(/-+([a-z0-9])/gi, (_, c: string) => c.toUpperCase())

/** Props React keeps for itself, never a provider's variant axis. */
const RESERVED_AXES = new Set(['children', 'key', 'ref'])

/**
 * Whether a style attribute sets only parameters an element can take from a
 * variant: custom properties, none important or also set by a rule (the
 * attribute beats a rule; a variant's class may not), on an element that
 * reads no state a section part provides (a provider of its own would not
 * share it).
 */
function parameters(
  own: readonly SourceDeclaration[],
  contributions: readonly Contribution[],
): boolean {
  return (
    own.every(
      (d) =>
        d.property.startsWith('--') &&
        !d.important &&
        /^[a-z_$][\w$]*$/i.test(axisName(d.property)) &&
        !RESERVED_AXES.has(axisName(d.property)) &&
        !contributions.some((c) => c.declaration.property === d.property),
    ) &&
    !contributions.some((c) =>
      c.path.some((key) => /^@within [^ ]+:/.test(key)),
    )
  )
}

/** Fold the planned rules and inline styles into one sketch per section. */
export function buildSections(
  page: Page,
  planned: PlannedRule[],
  inline: Map<HtmlElement, SourceDeclaration[]>,
  valueOf: (declaration: SourceDeclaration) => string,
  /** Root variables: substituted where the page reads them, never set. */
  rootDeclarations: ReadonlySet<number> = new Set(),
  /** The elements scripts build that are parts, and how their copies differ. */
  built?: BuiltPlan,
): StructureResult {
  const overrides = new Map<number, Outcome>()
  const notes: string[] = []
  const sources: Sources = new WeakMap()
  const live = planned.filter((rule) => !rule.reason)

  /** The stand-in root the built section hangs from; no markup carries it. */
  const builtRoot: HtmlElement = {
    type: 'element',
    id: -1,
    tag: 'template',
    attrs: [],
    children: [],
    line: 0,
  }
  const builtSection =
    built?.copies.size &&
    ({
      name: 'built',
      element: builtRoot,
      elements: [...built.copies.keys()],
      built: true,
    } as const)
  /**
   * The contexts the built parts read, with the built elements that read
   * each: the built section comes first, and a page element around one of
   * those elements provides the context, though no markup element reads it.
   */
  const builtReads = new Map<
    string,
    {
      context: SketchSection['contexts'][string]
      readers: HtmlElement[]
      position?: { match: Set<string>; parentOf: Set<string> }
    }
  >()
  const sections = [
    ...(builtSection ? [builtSection] : []),
    ...page.sections,
  ].map((section): SketchSection => {
    const isBuilt = 'built' in section
    const sketch: SketchSection = {
      name: section.name,
      root: section.element,
      ...(section.elements && !isBuilt && { only: new Set(section.elements) }),
      ...(isBuilt && { built: {} }),
      partOf: new Map(),
      styles: {},
      generated: new Map(),
      states: {},
      contexts: {},
      media: {},
      variants: {},
      variantOf: new Map(),
    }
    const elements = section.elements ?? [...walk(section.element)]
    const contributionsOf = new Map<HtmlElement, Contribution[]>()
    /** Style attributes that set only parameters: variant values. */
    const paramsOf = new Map<HtmlElement, SourceDeclaration[]>()
    const signatureOf = new Map<HtmlElement, string>()
    // Contexts found by position: their provider match and their readers.
    const placed = new Map<
      string,
      {
        /** Static selectors of the providers, or of their children. */
        match: Set<string>
        parentOf: Set<string>
        readers: Set<HtmlElement>
      }
    >()
    /** Built section only: each context's reading elements. */
    const readersOf = new Map<string, Set<HtmlElement>>()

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
            if (isBuilt)
              readersOf.set(
                name,
                (readersOf.get(name) ?? new Set()).add(element),
              )
            if (context.match || context.parentOf) {
              const entry = placed.get(name) ?? {
                match: new Set(),
                parentOf: new Set(),
                readers: new Set(),
              }
              if (context.match) entry.match.add(context.match)
              if (context.parentOf) entry.parentOf.add(context.parentOf)
              entry.readers.add(element)
              placed.set(name, entry)
            }
            if (context.root) known.root = context.root
            if (context.providers) known.providers = context.providers
            if (context.states)
              known.states = [
                ...new Set([...(known.states ?? []), ...context.states]),
              ]
          }
          Object.assign(sketch.media, rule.addedMedia)
          const pseudo = plan.pseudoElement
            ? `::${plan.pseudoElement.replace(/^:+/, '')}`
            : undefined
          const copy = built?.copies.get(element)
          const apart =
            copy?.value !== undefined &&
            !copy.base.has(appliedEntry(rule, index))
              ? [`@within ${builtContext(copy.key)}=${copy.value}`]
              : []
          const path = [
            ...rule.media,
            ...apart,
            ...plan.within,
            ...plan.conditions,
            ...(pseudo ? [pseudo] : []),
            ...(plan.pseudoState ? [plan.pseudoState] : []),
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
        if (parameters(own, contributions)) {
          paramsOf.set(element, own)
          signature.push(`params/${own.map((d) => d.property).join(',')}`)
        } else {
          signature.push(`inline/${element.id}`)
          contributions.push(...own.map(fromAttribute))
        }
      }
      contributionsOf.set(element, contributions)
      signatureOf.set(element, signature.join(' '))
    }

    // Every copy of a built key is one part: its contributions together.
    if (isBuilt) {
      const together = new Map<string, Contribution[]>()
      for (const element of elements) {
        const { key } = built!.copies.get(element)!
        const seen = (together.get(key) ?? []).map(
          (c) => `${c.declaration.id}|${c.path.join('/')}`,
        )
        together.set(key, [
          ...(together.get(key) ?? []),
          ...contributionsOf
            .get(element)!
            .filter(
              (c) => !seen.includes(`${c.declaration.id}|${c.path.join('/')}`),
            ),
        ])
      }
      for (const element of elements) {
        const { key } = built!.copies.get(element)!
        contributionsOf.set(element, together.get(key)!)
        signatureOf.set(element, `built/${key}`)
      }
    }

    // Context providers carry `$context`, so they need a part.
    const providers = new Map<HtmlElement, string[]>()
    for (const [name, context] of Object.entries(sketch.contexts))
      if (isBuilt && !context.root)
        builtReads.set(name, {
          context,
          readers: [...(readersOf.get(name) ?? [])],
          position: placed.get(name),
        })
    const contexts = [
      ...Object.entries(sketch.contexts).map(
        ([name, context]) => [name, context, placed.get(name)] as const,
      ),
      ...(isBuilt
        ? []
        : [...builtReads]
            .filter(([name]) => !(name in sketch.contexts))
            .map(
              ([name, read]) =>
                [
                  name,
                  read.context,
                  {
                    match: read.position?.match ?? new Set<string>(),
                    parentOf: read.position?.parentOf ?? new Set<string>(),
                    readers: new Set(read.readers),
                  },
                ] as const,
            )),
    ]
    for (const [name, context, position] of contexts) {
      if (context.root) continue
      // Read only by built elements: the provider holds one of them.
      const byBuilt = !isBuilt && !(name in sketch.contexts)
      const byMatch = position && [...position.match].map(compileMatcher)
      const byChild = position && [...position.parentOf].map(compileMatcher)
      const atPosition =
        position &&
        (position.match.size > 0 || position.parentOf.size > 0) &&
        ((element: HtmlElement) =>
          byMatch!.some((matches) => matches(element)) ||
          element.children.some(
            (child) =>
              child.type === 'element' &&
              byChild!.some((matches) => matches(child)),
          ))
      const readers = position ? [...position.readers] : []
      for (const element of elements) {
        if (atPosition) {
          // At its position, and holding one of its readers.
          if (
            !atPosition(element) ||
            !readers.some((reader) => holds(element, reader))
          )
            continue
        } else if (
          !classes(element).map(stateName).includes(name) ||
          (byBuilt && !readers.some((reader) => holds(element, reader)))
        )
          continue
        providers.set(element, [...(providers.get(element) ?? []), name])
        signatureOf.set(
          element,
          `${signatureOf.get(element)} context/${name}`.trim(),
        )
      }
    }

    // A page element that holds a built copy set apart provides its value.
    if (built && !isBuilt)
      for (const element of elements) {
        const provided = built.providers.get(element)
        if (!provided) continue
        providers.set(element, [...(providers.get(element) ?? []), ...provided])
        signatureOf.set(
          element,
          `${signatureOf.get(element)} ${provided.map((name) => `context/${name}`).join(' ')}`.trim(),
        )
      }
    if (isBuilt)
      for (const [key, values] of built!.values)
        sketch.contexts[builtContext(key)] = { values, providers: 'any' }

    // Elements that set parameters share a part only when two or more would,
    // each axis belongs to one part, and the element provides no context: a
    // provider of its own would hold the state apart from its readers.
    const groups = new Map<string, HtmlElement[]>()
    for (const element of paramsOf.keys()) {
      const signature = signatureOf.get(element)!
      groups.set(signature, [...(groups.get(signature) ?? []), element])
    }
    const claimed = new Set<string>()
    for (const group of groups.values()) {
      const axes = paramsOf.get(group[0]!)!.map((d) => axisName(d.property))
      if (
        group.length > 1 &&
        group.every((element) => !providers.has(element)) &&
        axes.every((axis) => !claimed.has(axis))
      ) {
        for (const axis of axes) claimed.add(axis)
        continue
      }
      for (const element of group) {
        const own = paramsOf.get(element)!
        paramsOf.delete(element)
        signatureOf.set(
          element,
          signatureOf
            .get(element)!
            .replace(/(^| )params\/\S+/, `$1inline/${element.id}`),
        )
        contributionsOf.get(element)!.push(...own.map(fromAttribute))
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
          isBuilt
            ? pascal(built!.copies.get(element)!.key)
            : section.elements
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
        // A part may provide several contexts (`.opt:hover` and a checked
        // input it holds): the rules tree keeps them space-separated.
        const provided = providers.get(element)
        if (provided) {
          const own = sketch.styles[name]!
          sketch.styles[name] = { $context: provided.join(' '), ...own }
          const from = sources.get(own)
          if (from) sources.set(sketch.styles[name]!, from)
        }
      }
      sketch.partOf.set(element, name)
      if (sketch.built) sketch.built[built!.copies.get(element)!.key] = name
      const params = paramsOf.get(element)
      if (params) {
        const values: Record<string, string> = {}
        for (const declaration of params) {
          const axis = axisName(declaration.property)
          const value = valueOf(declaration).trim()
          const variant = (sketch.variants[axis] ??= {
            part: name,
            property: declaration.property,
            values: {},
          })
          variant.values[value] ??= fold(
            [fromAttribute(declaration)],
            valueOf,
            sources,
          )
          values[axis] = value
        }
        sketch.variantOf.set(element, values)
      }
    }

    function partStyles(
      element: HtmlElement,
      part: string,
      contributions: Contribution[],
    ): Rules {
      contributions = dropDead(part, contributions)
      const keep: Contribution[] = []
      const byPseudo = new Map<string, Contribution[]>()
      for (const contribution of contributions) {
        const last = contribution.path.at(-1)
        if (
          !isBuilt &&
          last &&
          isPseudoKey(last) &&
          /^::(before|after)$/.test(last)
        )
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
   * Drop each write the source never applies: a heavier write to the same
   * element sets every field it sets under no condition it lacks, so wherever
   * it applies, it loses. Kept, it would win wherever toned nests it later.
   */
  function dropDead(part: string, contributions: Contribution[]) {
    return contributions.filter((c) => {
      const winner = contributions.find((d) => covers(d, c))
      if (winner && c.path.length)
        notes.push(
          `${part}: \`${c.selector}\` ${c.declaration.property} is dead in the source, where \`${winner.selector}\` always wins; dropped`,
        )
      return !winner
    })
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
  // A class inside :is(), :not(), :has() or :where(): a state reads its
  // attribute as the top level does, and any other class is renamed.
  const nested = (text: string) =>
    text.replace(/\.(-?[_a-zA-Z][\w-]*)/g, (_whole, name: string) =>
      dynamic.stateClasses.has(name)
        ? `[data-${stateName(name)}]`
        : `.${className(name)}`,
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
    // A compound that names the document matches only it, whatever else it
    // reads (`:root:not(.js):has(…)`); the imported sections sit below it.
    const documentLevel =
      compound.simples.some(
        (simple) =>
          (simple.kind === 'type' && ['html', 'body'].includes(simple.name)) ||
          (simple.kind === 'pseudo-class' && simple.name === 'root') ||
          (simple.kind === 'class' && dynamic.documentClasses.has(simple.name)),
      ) || compound.simples.every((simple) => simple.kind === 'universal')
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
/**
 * Where the markup breaks a sibling state read on the parent: a parent must
 * hold one such sibling, before the child (directly, for `+`).
 */
function siblingBreak(
  checks: readonly SiblingCheck[],
  scope: HtmlElement[],
): string | undefined {
  for (const check of checks) {
    const isChild = compileMatcher(check.child)
    const isSibling = compileMatcher(check.sibling)
    for (const element of scope) {
      if (!isChild(element)) continue
      const kids = (element.parent?.children ?? []).filter(
        (node): node is HtmlElement => node.type === 'element',
      )
      const held = kids.filter((kid) => isSibling(kid))
      if (held.length !== 1)
        return `${check.child}: its parent holds ${held.length} ${check.sibling}; :has(> ${check.sibling}) would read any of them`
      const gap = kids.indexOf(element) - kids.indexOf(held[0]!)
      if (gap < 1 || (check.adjacent && gap !== 1))
        return `${check.child}: the ${check.sibling} its parent holds is not the sibling before it`
    }
  }
  return undefined
}

function holds(ancestor: HtmlElement, element: HtmlElement): boolean {
  for (let node = element.parent; node; node = node.parent)
    if (node === ancestor) return true
  return false
}
