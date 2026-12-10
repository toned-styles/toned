/**
 * Match a static selector against the page tree. Only what the markup decides
 * takes part: tags, classes, ids, attributes, and the descendant and child
 * combinators. Conditions (pseudo-classes, states) are toned's to apply.
 */
import type { HtmlElement } from './html.ts'
import { attr, classes } from './html.ts'
import type { Compound, Simple } from './selector.ts'
import { parseSelectorList } from './selector.ts'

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

/** A matcher for a static selector such as `.nav .links > a`. */
export const compileMatcher = (selector: string) => {
  const lists = parseSelectorList(selector)
  return (element: HtmlElement) =>
    lists.some((complex) =>
      matchesFrom(element, complex.compounds, complex.compounds.length - 1),
    )
}
