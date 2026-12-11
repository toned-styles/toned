import { expect, test } from 'vitest'

import { parseSelectorList, planSelector, specificity } from './selector.ts'

const dynamic = {
  stateClasses: new Set(['on', 'scrolled', 'js', 'in']),
  documentClasses: new Set(['js']),
  dynamicAttributes: new Set(['aria-current', 'aria-expanded', 'hidden']),
}
const plan = (selector: string) =>
  planSelector(parseSelectorList(selector)[0]!, dynamic)

test('a selector list splits into complex selectors with compounds and combinators', () => {
  const [a, b] = parseSelectorList('.links a, .nav > .text:hover::before')
  expect(
    a!.compounds.map((c) => [c.combinator, c.simples.map((s) => s.text)]),
  ).toEqual([
    [null, ['.links']],
    [' ', ['a']],
  ])
  expect(
    b!.compounds.map((c) => [c.combinator, c.simples.map((s) => s.text)]),
  ).toEqual([
    [null, ['.nav']],
    ['>', ['.text', ':hover', '::before']],
  ])
  expect(
    parseSelectorList('.a:not( .b , .c )')[0]!.compounds[0]!.simples.map(
      (s) => s.text,
    ),
  ).toEqual(['.a', ':not( .b , .c )'])
})

test('specificity counts ids, classes and types', () => {
  expect(specificity(parseSelectorList('#a .b:hover p::before')[0]!)).toEqual([
    1, 2, 2,
  ])
  expect(specificity(parseSelectorList(':where(.a) b')[0]!)).toEqual([0, 0, 1])
  expect(specificity(parseSelectorList('.a:not(.b, #c)')[0]!)).toEqual([
    1, 1, 0,
  ])
})

test('pseudo-classes, state classes and dynamic attributes on the subject become conditions', () => {
  expect(plan('.btn.line:hover')).toMatchObject({
    match: '.btn.line',
    conditions: [':hover'],
  })
  expect(plan('.beat.on')).toMatchObject({
    match: '.beat',
    conditions: [':on'],
    states: { on: '[data-on]' },
  })
  expect(plan('.dot[aria-current="true"]')).toMatchObject({
    match: '.dot',
    conditions: [':aria-current-true'],
    states: { 'aria-current-true': '[aria-current="true"]' },
  })
  expect(plan('.tab[aria-expanded="true"]')).toMatchObject({
    conditions: [':expanded'],
    states: {},
  })
  expect(plan('.item:nth-child(2)::after')).toMatchObject({
    match: '.item',
    conditions: [':nth-child(2)'],
    pseudoElement: '::after',
  })
  expect(plan('a[href="#how"]')).toMatchObject({
    match: 'a[href="#how"]',
    conditions: [],
  })
  expect(plan('.x:not(.on)')).toMatchObject({
    match: '.x',
    conditions: [':not([data-on])'],
  })
})

test('descendant state selectors become parent conditions', () => {
  expect(plan('.js .beat.on')).toMatchObject({
    match: '.beat',
    within: ['@within js'],
    conditions: [':on'],
    contexts: { js: { root: '[data-js]' } },
  })
  expect(plan('.nav.scrolled .links a')).toMatchObject({
    match: '.nav .links a',
    within: ['@within nav:scrolled'],
    contexts: { nav: { states: ['scrolled'] } },
    states: { scrolled: '[data-scrolled]' },
  })
  expect(plan('.card:hover .title')).toMatchObject({
    match: '.card .title',
    within: ['@within card:hover'],
    contexts: { card: { states: ['hover'] } },
  })
})

test('a child with no class of its own is each child the parent holds, under its conditions', () => {
  expect(plan('.copy > :nth-child(2)')).toMatchObject({
    match: '.copy > *',
    conditions: [':nth-child(2)'],
  })
  expect(plan('.copy > *')).toMatchObject({
    match: '.copy > *',
    conditions: [],
  })
  expect(plan('.copy > :nth-child(2)').structural).toBeUndefined()
  // A descendant could be any element at any depth: it stays structural.
  expect(plan('.copy :nth-child(2)').structural).toMatch(
    /no element of its own/,
  )
  expect(plan('.on > :first-child').structural).toBeDefined()
  expect(plan('body > *').structural).toMatch(/document/)
})

test('what toned cannot express is structural, with a reason', () => {
  expect(plan('.a + .b').structural).toMatch(/sibling/)
  expect(plan('.a ~ .b').structural).toMatch(/sibling/)
  expect(plan('.a:has(img)').structural).toMatch(/:has/)
  expect(plan('.a:not(.b .c)').structural).toMatch(/:not/)
  expect(plan('.dark :focus-visible').structural).toMatch(
    /no element of its own/,
  )
  expect(plan('*').structural).toMatch(/document/)
  expect(plan('.a.on.in .b').structural).toMatch(/one state/)
})

test('an attribute operator with a bar is not part of the name', () => {
  const [simple] = parseSelectorList('[lang|=en]')[0]!.compounds[0]!.simples
  expect([simple!.name, simple!.arg]).toEqual(['lang', '|=en'])
})

test('a state class the markup already carries is the element itself, under that state', () => {
  const withMarkup = { ...dynamic, markupStates: new Set(['on']) }
  const planned = (selector: string) =>
    planSelector(parseSelectorList(selector)[0]!, withMarkup)
  expect(planned('.trace .on')).toMatchObject({
    match: '.trace .on',
    conditions: [':on'],
  })
  expect(planned('.trace .on').structural).toBeUndefined()
  expect(planned('.trace .on:hover')).toMatchObject({
    match: '.trace .on',
    conditions: [':on', ':hover'],
  })
  // A state the markup never carries still has no element of its own.
  expect(planned('.trace .in').structural).toMatch(/no element of its own/)
  expect(plan('.trace .on').structural).toMatch(/no element of its own/)
})

test('an ancestor pseudo-class toned has no name for is a state the ancestor declares', () => {
  expect(plan('.bar:nth-child(2) .fill')).toMatchObject({
    match: '.bar .fill',
    within: ['@within bar:nth-child-2'],
    states: { 'nth-child-2': ':nth-child(2)' },
    contexts: { bar: { states: ['nth-child-2'] } },
  })
  expect(plan('.js .faq:not(.in) details')).toMatchObject({
    match: '.faq details',
    within: ['@within js', '@within faq:not-data-in'],
    states: { 'not-data-in': ':not([data-in])' },
    contexts: { faq: { states: ['not-data-in'] } },
  })
  expect(plan('.faq:not(.a .b) p').structural).toMatch(/complex :not/)
})

test('html:not(.js) is a document context the root provides while it matches', () => {
  expect(plan('html:not(.js) .stage .later')).toMatchObject({
    match: '.stage .later',
    within: ['@within not-data-js'],
    contexts: { 'not-data-js': { root: ':not([data-js])' } },
  })
})

test('html, body and :root as the subject are their own element; * is still the document', () => {
  expect(plan('body')).toMatchObject({ match: 'body', conditions: [] })
  expect(plan(':root')).toMatchObject({ match: 'html' })
  expect(plan('html.on')).toMatchObject({ match: 'html', conditions: [':on'] })
  expect(plan('body').structural).toBeUndefined()
  expect(plan('*').structural).toMatch(/document/)
  expect(plan('html *').structural).toMatch(/document/)
})
