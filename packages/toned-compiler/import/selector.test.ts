import { expect, test } from 'vitest'

import {
  expandIs,
  parseSelectorList,
  planSelector,
  specificity,
} from './selector.ts'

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
    conditions: [':nth-child-2'],
    pseudoElement: '::after',
  })
  expect(plan('a[href="#how"]')).toMatchObject({
    match: 'a[href="#how"]',
    conditions: [],
  })
  expect(plan('.x:not(.on)')).toMatchObject({
    match: '.x',
    conditions: [':not-data-on'],
    states: { 'not-data-on': ':not([data-on])' },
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
    conditions: [':nth-child-2'],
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
  // A state the markup never carries has no element of its own: a script
  // places it.
  expect(planned('.trace .in').structural).toMatch(/^no markup carries \.in;/)
  expect(plan('.trace .on').structural).toMatch(/^no markup carries \.on;/)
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
  expect(plan('.faq:not(.on .b) p').structural).toMatch(/complex :not/)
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

test('a sibling with no state is the markup to decide', () => {
  expect(plan('.letter p + p')).toMatchObject({
    match: '.letter p + p',
    conditions: [],
  })
  expect(plan('.letter p + p').structural).toBeUndefined()
  expect(plan('.a ~ .b:hover')).toMatchObject({
    match: '.a ~ .b',
    conditions: [':hover'],
  })
  expect(plan('.list > li + li')).toMatchObject({ match: '.list > li + li' })
  // A sibling the port names only by a class it drops cannot hold a state.
  expect(plan('.tab.on + .panel').structural).toMatch(/:has.*\.tab/)
})

test('a sibling in a state is a state of the parent that holds both', () => {
  expect(plan('.opt input:checked + .box')).toMatchObject({
    match: '.opt input + .box',
    within: ['@within holds-input:has-child-input-checked'],
    states: { 'has-child-input-checked': ':has(> input:checked)' },
    contexts: {
      'holds-input': {
        parentOf: '.opt input + .box',
        states: ['has-child-input-checked'],
      },
    },
    siblings: [
      { child: '.opt input + .box', sibling: 'input', adjacent: true },
    ],
  })
  // Further down, the parent of the sibling's neighbour still provides it.
  expect(plan('.devs input:checked ~ .box .pic img')).toMatchObject({
    match: '.devs input ~ .box .pic img',
    within: ['@within holds-input:has-child-input-checked'],
    contexts: { 'holds-input': { parentOf: '.devs input ~ .box' } },
    siblings: [
      { child: '.devs input ~ .box', sibling: 'input', adjacent: false },
    ],
  })
  // An ancestor's own state stays its own context.
  expect(plan('.sw .opt:hover input:not(:checked) + .box')).toMatchObject({
    within: [
      '@within opt:hover',
      '@within holds-input:has-child-input-not-checked',
    ],
    states: { 'has-child-input-not-checked': ':has(> input:not(:checked))' },
  })
})

test('the root holding several states is one document context', () => {
  expect(plan(':root:not(.js):has(#dev-ring:checked) .kit')).toMatchObject({
    match: '.kit',
    within: ['@within not-data-js-has-dev-ring-checked'],
    contexts: {
      'not-data-js-has-dev-ring-checked': {
        root: ':not([data-js]):has(#dev-ring:checked)',
      },
    },
  })
})

test('a :not() of static markup is the markup to decide', () => {
  expect(plan('.picker:not(.bstage .picker)')).toMatchObject({
    match: '.picker:not(.bstage .picker)',
    conditions: [],
  })
  expect(plan('.x:not(.y) a')).toMatchObject({
    match: '.x:not(.y) a',
    within: [],
  })
  // A :not() of a state stays a condition.
  expect(plan('.x:not(.on)')).toMatchObject({
    match: '.x',
    conditions: [':not-data-on'],
    states: { 'not-data-on': ':not([data-on])' },
  })
})

test(':has() on the subject is a state named after what it holds', () => {
  expect(plan('.opt:has(input:checked)')).toMatchObject({
    match: '.opt',
    conditions: [':has-input-checked'],
    states: { 'has-input-checked': ':has(input:checked)' },
  })
  expect(plan('.opt:has(.on)')).toMatchObject({
    states: { 'has-data-on': ':has([data-on])' },
  })
  // A class the port does not keep cannot be named in a state; an id it
  // keeps can.
  expect(plan('.opt:has(.chip)').structural).toMatch(/:has.*\.chip/)
  expect(plan('.opt:has(#dev-ring:checked)')).toMatchObject({
    states: { 'has-dev-ring-checked': ':has(#dev-ring:checked)' },
  })
  // On an ancestor it is a state that ancestor's context declares.
  expect(plan('.opt:has(input:checked) .x')).toMatchObject({
    match: '.opt .x',
    within: ['@within opt:has-input-checked'],
    states: { 'has-input-checked': ':has(input:checked)' },
    contexts: { opt: { states: ['has-input-checked'] } },
  })
})

test('an ancestor with only a state is a context its static position provides', () => {
  expect(plan('.dots [aria-current="true"] i')).toMatchObject({
    match: '.dots * i',
    within: ['@within dots-aria-current:aria-current-true'],
    states: { 'aria-current-true': '[aria-current="true"]' },
    contexts: {
      'dots-aria-current': {
        match: '.dots *',
        states: ['aria-current-true'],
      },
    },
  })
  expect(plan('.dots > [aria-current="true"] > i')).toMatchObject({
    match: '.dots > * > i',
    contexts: { 'dots-aria-current': { match: '.dots > *' } },
  })
  // With no static ancestor before it, nothing places the provider.
  expect(plan('[aria-current="true"] i').structural).toMatch(
    /no element to provide it/,
  )
})

test('a subject only a script gives its class to is reported as the script placing it', () => {
  expect(plan('.on').structural).toBe(
    'no markup carries .on; only a script adds it, so no part says which element it styles',
  )
  expect(plan('.on::after').structural).toMatch(/^no markup carries \.on;/)
})

test('a list inside :is() or :where() is one selector per branch', () => {
  const texts = (text: string) =>
    expandIs(parseSelectorList(text)[0]!).map((selector) => selector.text)
  expect(texts('.hero.zz :is(.pic, .dots i)')).toEqual([
    '.hero.zz .pic',
    '.hero.zz .dots i',
  ])
  expect(texts('.hero :is(.pill, .hs)::before')).toEqual([
    '.hero .pill::before',
    '.hero .hs::before',
  ])
  expect(texts('.x:where(.a, [open]) > b')).toEqual([
    '.x.a > b',
    '.x[open] > b',
  ])
  expect(texts(':is(.a, .b) :is(i, u)')).toEqual([
    '.a i',
    '.a u',
    '.b i',
    '.b u',
  ])
  // A branch that cannot sit in place keeps the selector whole.
  expect(texts('.x:is(.a b)')).toEqual(['.x:is(.a b)'])
  expect(texts('.x:is(div)')).toEqual(['.x:is(div)'])
})

test('a pseudo-class the core does not build in is a state the brand declares, named after its selector', () => {
  expect(plan('.dot:first-child')).toMatchObject({
    match: '.dot',
    conditions: [':first-child'],
    states: { 'first-child': ':first-child' },
  })
  expect(plan('.copy > :nth-child(2)')).toMatchObject({
    conditions: [':nth-child-2'],
    states: { 'nth-child-2': ':nth-child(2)' },
  })
  expect(plan('.field:disabled')).toMatchObject({
    conditions: [':disabled'],
    states: { disabled: ':disabled' },
  })
  expect(plan('.x:not(:first-child)')).toMatchObject({
    conditions: [':not-first-child'],
    states: { 'not-first-child': ':not(:first-child)' },
  })
  // The built-in pseudo-classes stay as they are, with nothing declared.
  expect(plan('.btn:focus-visible')).toMatchObject({
    conditions: [':focus-visible'],
    states: {},
  })
})

test('a state name keeps the combinators its selector reads', () => {
  expect(plan('.a:has(> input:checked)').conditions).toEqual([
    ':has-child-input-checked',
  ])
  expect(plan('.a:has(input:checked)').conditions).toEqual([
    ':has-input-checked',
  ])
  expect(plan('.a:has(input + .on)').conditions).toEqual([
    ':has-input-next-data-on',
  ])
})
