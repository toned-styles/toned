import { expect, test } from 'vitest'

import { parseStylesheet } from './css.ts'
import { documentLayer, focusRingRewrites } from './document.ts'

const parse = (text: string) =>
  parseStylesheet(text, { origin: 'style:0', line: 1 })

test('the reset, reduced-motion stop and focus ring become the brand document', () => {
  const { rules, declarations } = parse(`
* { box-sizing: border-box; }
:focus-visible { outline: 2px solid #111; outline-offset: 3px; border-radius: 6px; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; scroll-behavior: auto !important; } }
@media (prefers-reduced-motion: reduce) { * { transition: none; } }
* { margin: 0 }
`)
  const { document, outcomes } = documentLayer(rules, (d) => d.value)
  expect(document).toEqual({
    boxSizing: 'border-box',
    focusRing: {
      width: '2px',
      style: 'solid',
      color: '#111',
      offset: '3px',
      radius: '6px',
    },
    reducedMotion: ['transitions', 'animations', 'smooth-scroll'],
  })
  const outcome = (property: string, index = 0) =>
    outcomes.get(declarations.filter((d) => d.property === property)[index]!.id)
  expect(outcome('box-sizing')).toEqual({
    kind: 'token',
    prop: 'document.boxSizing',
    token: 'border-box',
  })
  expect(outcome('outline')).toEqual({
    kind: 'token',
    prop: 'document.focusRing',
    token: '2px solid #111',
  })
  expect(outcome('scroll-behavior')).toEqual({
    kind: 'token',
    prop: 'document.reducedMotion',
    token: 'smooth-scroll',
  })
  // Without !important the stop is weaker than the layer's: not carried.
  expect(outcome('transition', 1)).toBeUndefined()
  expect(outcome('margin')).toBeUndefined()
})

test('a stop on every element and its ::before and ::after reaches pseudo-elements', () => {
  const { rules, declarations } = parse(`
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`)
  const { document, outcomes } = documentLayer(rules, (d) => d.value)
  expect(document).toEqual({
    reducedMotion: ['transitions', 'animations'],
    reducedMotionPseudoElements: true,
  })
  for (const declaration of declarations)
    expect(outcomes.get(declaration.id)?.kind).toBe('token')
})

test('a pseudo-element stop narrower than the element stop stays as written', () => {
  const { rules, declarations } = parse(`
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
@media (prefers-reduced-motion: reduce) { *, *::before { animation: none !important; } }
`)
  const { document, outcomes } = documentLayer(rules, (d) => d.value)
  expect(document).toEqual({ reducedMotion: ['transitions', 'animations'] })
  expect(outcomes.get(declarations[2]!.id)).toBeUndefined()
})

test('a ring colour under an ancestor becomes that ancestor’s --focus-ring', () => {
  const { rules } = parse(`.dark :focus-visible { outline-color: #fff }
.dark :focus-visible { outline-color: #fff; outline-width: 1px }
.dark :focus-visible:hover { outline-color: #fff }`)
  const rewrites = focusRingRewrites(rules)
  expect(rewrites.size).toBe(1)
  const rule = rewrites.get(rules[0]!.id)!
  expect(rule.selector).toBe('.dark')
  expect(rule.declarations.map((d) => [d.id, d.property, d.value])).toEqual([
    [rules[0]!.declarations[0]!.id, '--focus-ring', '#fff'],
  ])
})

test('a ring rewrite keeps a selector list whole', () => {
  const { rules } = parse(
    `:is(.a, .b) :focus-visible, .c :focus-visible { outline-color: red }`,
  )
  expect(focusRingRewrites(rules).get(rules[0]!.id)?.selector).toBe(
    ':is(.a, .b), .c',
  )
})
