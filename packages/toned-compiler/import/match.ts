/**
 * Match a static selector against the page tree. Only what the markup decides
 * takes part: tags, classes, ids, attributes, every combinator, and a
 * `:not()` of such a selector. Conditions (pseudo-classes, states) are
 * toned's to apply.
 */
import type { HtmlElement } from './html.ts'
import { attr, classes } from './html.ts'
import type { ComplexSelector, Compound, Simple } from './selector.ts'
import { isStaticSelector, parseSelectorList } from './selector.ts'

const matchesAttribute = (element: HtmlElement, simple: Simple) => {
  const value = attr(element, simple.name)
  if (value === undefined) return false
  if (simple.arg === undefined) return true
  const [, op, expected = ''] = /^([~|^$*]?=)(.*)$/s.exec(simple.arg) ?? []
  switch (op) {
    case '=':
      return value === expected
    case '~=':
      return value.split(/\s+/).includes(expected)
    case '|=':
      return value === expected || value.startsWith(`${expected}-`)
    case '^=':
      return expected !== '' && value.startsWith(expected)
    case '$=':
      return expected !== '' && value.endsWith(expected)
    case '*=':
      return expected !== '' && value.includes(expected)
    default:
      return false
  }
}

const matchesSimple = (element: HtmlElement, simple: Simple) => {
  switch (simple.kind) {
    case 'type':
      return element.tag === simple.name.toLowerCase()
    case 'universal':
      return true
    case 'class':
      return classes(element).includes(simple.name)
    case 'id':
      return attr(element, 'id') === simple.name
    case 'attribute':
      return matchesAttribute(element, simple)
    case 'pseudo-class':
      if (simple.name === 'not' && simple.arg !== undefined) {
        const inner = parseSelectorList(simple.arg)
        if (inner.every((complex) => isStaticSelector(complex)))
          return !inner.some((complex) => matchesComplex(element, complex))
      }
      return true
    default:
      // Conditions are not the markup's to decide.
      return true
  }
}

const matchesCompound = (element: HtmlElement, compound: Compound) =>
  compound.simples.every((simple) => matchesSimple(element, simple))

const matchesFrom = (
  element: HtmlElement,
  compounds: Compound[],
  index: number,
): boolean => {
  const compound = compounds[index]!
  if (!matchesCompound(element, compound)) return false
  if (index === 0) return true
  if (compound.combinator === '+') {
    const before = previousElement(element)
    return before ? matchesFrom(before, compounds, index - 1) : false
  }
  if (compound.combinator === '~') {
    for (let before = previousElement(element); before;) {
      if (matchesFrom(before, compounds, index - 1)) return true
      before = previousElement(before)
    }
    return false
  }
  if (compound.combinator === '>') {
    return element.parent
      ? matchesFrom(element.parent, compounds, index - 1)
      : false
  }
  for (let up = element.parent; up; up = up.parent) {
    if (matchesFrom(up, compounds, index - 1)) return true
  }
  return false
}

const previousElement = (element: HtmlElement): HtmlElement | undefined => {
  const siblings = element.parent?.children ?? []
  let before: HtmlElement | undefined
  for (const node of siblings) {
    if (node === element) return before
    if (node.type === 'element') before = node
  }
  return undefined
}

const matchesComplex = (element: HtmlElement, complex: ComplexSelector) =>
  matchesFrom(element, complex.compounds, complex.compounds.length - 1)

/** A matcher for a static selector such as `.nav .links > a`. */
export const compileMatcher = (selector: string) => {
  const lists = parseSelectorList(selector)
  return (element: HtmlElement) =>
    lists.some((complex) => matchesComplex(element, complex))
}
