/**
 * The page's document-wide rules as the brand's `document` layer.
 *
 * `* { box-sizing }`, a reduced-motion `*` stop with `!important`, and the
 * `:focus-visible` ring style every element and belong to no part. Each
 * becomes a field of the site system's `document`, which renders the same
 * rule. A ring colour set under an ancestor (`.dark :focus-visible`) becomes
 * that ancestor's `--focus-ring`, which the layer's ring reads first; the
 * custom property inherits to the same descendants the selector reached.
 *
 * @module import/document
 */
import type { SourceDeclaration, SourceRule } from './css.ts'
import { parseSelectorList } from './selector.ts'
import type { Outcome } from './vocabulary.ts'

export type ReducedMotionStop = 'transitions' | 'animations' | 'smooth-scroll'

/** The site system's `SiteDocument`, as the importer fills it. */
export interface DocumentLayer {
  boxSizing?: 'border-box' | 'content-box'
  focusRing?: {
    width: string
    color: string
    style?: string
    offset?: string
    radius?: string
  }
  reducedMotion?: ReducedMotionStop[]
  reducedMotionPseudoElements?: boolean
}

/** `*, *::before, *::after`, in any order: every element and its pseudo-elements. */
const reachesPseudoElements = (selector: string) =>
  selector
    .split(',')
    .map((item) => item.trim())
    .sort()
    .join() === '*,*::after,*::before'
const REDUCED = /^@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)$/
const RING_STYLES = new Set(['solid', 'dashed', 'dotted', 'double'])
const STOPS: Record<string, [string, ReducedMotionStop]> = {
  transition: ['none', 'transitions'],
  animation: ['none', 'animations'],
  'scroll-behavior': ['auto', 'smooth-scroll'],
}

const token = (prop: string, value: string): Outcome => ({
  kind: 'token',
  prop: `document.${prop}`,
  token: value,
})

export function documentLayer(
  rules: readonly SourceRule[],
  valueOf: (declaration: SourceDeclaration) => string,
): { document: DocumentLayer; outcomes: Map<number, Outcome> } {
  const document: DocumentLayer = {}
  const outcomes = new Map<number, Outcome>()
  const stops = new Set<ReducedMotionStop>()
  // Stops written for `*, *::before, *::after`, by declaration.
  const pseudoStops = new Map<number, ReducedMotionStop>()
  for (const rule of rules) {
    if (rule.kind !== 'style') continue
    // A list split into a rule per selector is still the list it was written as.
    const selector = (rule.list ?? rule.selector).trim()
    const plain = !rule.atRules.length
    for (const declaration of rule.declarations) {
      const value = valueOf(declaration).trim()
      if (selector === '*' && plain) {
        if (
          declaration.property === 'box-sizing' &&
          !declaration.important &&
          (value === 'border-box' || value === 'content-box')
        ) {
          document.boxSizing = value
          outcomes.set(declaration.id, token('boxSizing', value))
        }
      } else if (
        (selector === '*' || reachesPseudoElements(selector)) &&
        rule.atRules.length === 1 &&
        REDUCED.test(rule.atRules[0]!)
      ) {
        const stop = STOPS[declaration.property]
        if (stop && declaration.important && value === stop[0]) {
          if (selector === '*') {
            stops.add(stop[1])
            outcomes.set(declaration.id, token('reducedMotion', stop[1]))
          } else pseudoStops.set(declaration.id, stop[1])
        }
      } else if (selector === ':focus-visible' && plain) {
        if (declaration.important) continue
        const ring = (document.focusRing ??= { width: '', color: '' })
        if (declaration.property === 'outline') {
          const [width, style, ...color] = value.split(/\s+/)
          if (!width || !style || !RING_STYLES.has(style) || !color.length)
            continue
          Object.assign(ring, { width, style, color: color.join(' ') })
          outcomes.set(declaration.id, token('focusRing', value))
        } else if (declaration.property === 'outline-offset') {
          ring.offset = value
          outcomes.set(declaration.id, token('focusRing.offset', value))
        } else if (declaration.property === 'border-radius') {
          ring.radius = value
          outcomes.set(declaration.id, token('focusRing.radius', value))
        }
      }
    }
  }
  // A ring with no outline of its own is no ring: its parts stay as written.
  if (document.focusRing && !document.focusRing.width) {
    for (const rule of rules)
      if (rule.selector.trim() === ':focus-visible')
        for (const declaration of rule.declarations)
          outcomes.delete(declaration.id)
    delete document.focusRing
  } else if (document.focusRing) {
    const { width, style, color, offset, radius } = document.focusRing
    document.focusRing = {
      width,
      ...(style && { style }),
      color,
      ...(offset && { offset }),
      ...(radius && { radius }),
    }
  }
  // The layer's stop reaches pseudo-elements for every stop it makes, or for
  // none: a narrower pseudo-element stop stays as written.
  const reach = new Set(pseudoStops.values())
  const all = new Set([...stops, ...reach])
  if (
    reach.size &&
    [...all].every((stop) => stop === 'smooth-scroll' || reach.has(stop))
  ) {
    for (const [id, stop] of pseudoStops) {
      stops.add(stop)
      outcomes.set(id, token('reducedMotion', stop))
    }
    document.reducedMotionPseudoElements = true
  }
  if (stops.size)
    document.reducedMotion = (
      ['transitions', 'animations', 'smooth-scroll'] as const
    ).filter((stop) => stops.has(stop))
  return { document, outcomes }
}

/**
 * Rules that only colour the ring under an ancestor, rewritten as that
 * ancestor setting `--focus-ring`, by rule id. Declaration ids are kept, so
 * each outcome still belongs to the declaration the page wrote.
 */
export function focusRingRewrites(
  rules: readonly SourceRule[],
): Map<number, SourceRule> {
  const rewrites = new Map<number, SourceRule>()
  for (const rule of rules) {
    if (rule.kind !== 'style' || rule.atRules.length) continue
    if (!rule.declarations.length) continue
    if (
      !rule.declarations.every(
        (d) => d.property === 'outline-color' && !d.important,
      )
    )
      continue
    const list = parseSelectorList(rule.selector)
    const ancestors: string[] = []
    for (const complex of list) {
      const last = complex.compounds[complex.compounds.length - 1]
      if (
        complex.compounds.length < 2 ||
        last?.combinator !== ' ' ||
        last.simples.length !== 1 ||
        last.simples[0]!.text !== ':focus-visible'
      )
        break
      ancestors.push(complex.text.trim().replace(/\s+:focus-visible$/, ''))
    }
    if (ancestors.length !== list.length) continue
    rewrites.set(rule.id, {
      ...rule,
      selector: ancestors.join(', '),
      declarations: rule.declarations.map((declaration) => ({
        ...declaration,
        property: '--focus-ring',
      })),
    })
  }
  return rewrites
}
