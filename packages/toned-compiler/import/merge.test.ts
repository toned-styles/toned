import { expect, test } from 'vitest'

import { mergeSectionPlans } from './merge.ts'

test('contexts that two sections declare join their states', () => {
  const merged = mergeSectionPlans([
    { states: {}, media: {}, contexts: { button: { states: ['pressed'] } } },
    {
      states: {},
      media: {},
      contexts: {
        button: { states: ['aria-selected-true'] },
        open: { root: '[data-open]' },
      },
    },
  ])
  expect(merged.contexts).toEqual({
    button: { states: ['pressed', 'aria-selected-true'] },
    open: { root: '[data-open]' },
  })
})

test('states and media with one name merge when they agree and are refused when they differ', () => {
  const a = {
    states: { on: '[data-on]' },
    media: { 'max-640': '(max-width: 640px)' },
    contexts: {},
  }
  expect(mergeSectionPlans([a, a]).states).toEqual({ on: '[data-on]' })
  expect(() => mergeSectionPlans([a, { ...a, states: { on: '.on' } }])).toThrow(
    /state on is \[data-on\] in one section and \.on in another/,
  )
  expect(() =>
    mergeSectionPlans([
      { states: {}, media: {}, contexts: { b: { root: '.b' } } },
      { states: {}, media: {}, contexts: { b: { root: '.c' } } },
    ]),
  ).toThrow(/context b/)
})
