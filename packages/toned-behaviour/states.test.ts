import { defineSystem } from '@toned/core'
import { expect, test } from 'vitest'

import * as families from './families/index.ts'
import { behaviourStates, createBehaviour, statesOf } from './index.ts'

test('every state a shipped behaviour writes has a declaration a system can take', () => {
  for (const behaviour of Object.values(families)) {
    for (const name of statesOf(behaviour))
      expect(behaviourStates).toHaveProperty(name)
  }
})

test('a toned system accepts the declarations as its states', () => {
  expect(() =>
    defineSystem({
      id: 'behaviour-states',
      tokens: {},
      conditions: { states: behaviourStates },
    }),
  ).not.toThrow()
})

test('statesOf lists the states a behaviour can write, held included', () => {
  expect([...statesOf(families.carousel)].sort()).toEqual([
    'current',
    'done',
    'held',
    'was',
  ])
  expect(
    createBehaviour(families.carousel).attributes('Root'),
  ).not.toHaveProperty('data-held')
})
