import { defineSystem } from '@toned/core'
import { expect, test } from 'vitest'

import * as families from './families/index.ts'
import {
  behaviourStates,
  createBehaviour,
  statesOf,
  type Behaviour,
} from './index.ts'
import { toAttributes } from './web/index.ts'

// Every shipped behaviour, as one type the checks take.
const shipped = Object.values(families) as unknown as readonly Behaviour[]

test('every state a shipped behaviour writes has a declaration a system can take', () => {
  for (const behaviour of shipped) {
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
    toAttributes(createBehaviour(families.carousel).semantics('Root')),
  ).not.toHaveProperty('data-held')
})
