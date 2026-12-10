import { describe, expect, test } from 'vitest'

import * as families from '../families/index.ts'
import { rovingFocus } from '../focus.ts'
import { defineBehaviour, type Behaviour } from '../kernel.ts'
import { checkBehaviour, checkIntents } from './index.ts'

// Every shipped behaviour, as one type the checks take.
const shipped = Object.values(families) as unknown as readonly Behaviour[]

describe('checkBehaviour', () => {
  test('every shipped behaviour keeps its structural contracts', () => {
    for (const behaviour of shipped)
      expect({
        name: behaviour.name,
        violations: checkBehaviour(behaviour),
      }).toEqual({
        name: behaviour.name,
        violations: [],
      })
  })

  test('reports a relation to an item part from a part that is not an item', () => {
    const broken = defineBehaviour({
      name: 'broken',
      options: {},
      init: () => ({ open: false }),
      intents: { activate: (state) => ({ open: !state.open }) },
      parts: {
        Trigger: {
          role: 'button',
          controls: 'Panel',
          on: { activate: 'activate' },
        },
        Panel: { item: true },
      },
    })
    expect(checkBehaviour(broken)).toEqual([
      {
        contract: 'relation',
        part: 'Trigger',
        message:
          'broken.Trigger controls the item part Panel but is not an item, so it cannot name one',
      },
    ])
  })

  test('reports a roving part that is not an item and a roving role the keymap does not cover', () => {
    const broken = defineBehaviour({
      name: 'roving',
      options: {},
      init: () => ({}),
      intents: { noop: (state) => state },
      parts: {
        Lone: { focus: rovingFocus(), role: 'tab' },
        Row: { item: true, focus: rovingFocus(), role: 'link' },
      },
    })
    expect(
      checkBehaviour(broken).map((violation) => violation.contract),
    ).toEqual(['keyboard', 'keyboard'])
  })

  test('reports a timed behaviour that still advances while held', () => {
    const leaky = defineBehaviour({
      name: 'leaky',
      options: {},
      init: () => ({ index: 0 }),
      intents: { next: (state) => ({ index: state.index + 1 }) },
      parts: {
        Root: {},
        Dot: { item: true, on: { animationend: 'next' } },
      },
      holds: ['hover'],
      advance: { intent: 'next', every: () => 1000 },
    })
    expect(checkBehaviour(leaky)).toEqual([
      {
        contract: 'holds',
        part: 'Dot',
        message:
          'leaky.Dot maps animationend to the advance intent outside `advance.on`, so a hold does not stop it',
      },
    ])
  })
})

describe('checkIntents', () => {
  test('passes when each intent leads to the expected state', () => {
    expect(
      checkIntents(families.carousel, [
        {
          counts: { Slide: 3 },
          steps: [['next'], ['next'], ['next']],
          expect: { index: 0, was: 2 },
        },
        {
          counts: { Slide: 3 },
          steps: [['go', 2]],
          expect: { index: 2, was: 0 },
        },
      ]),
    ).toEqual([])
  })

  test('reports the case whose state differs', () => {
    expect(
      checkIntents(families.tabs, [
        { steps: [['select', 2]], expect: { selected: 1 } },
      ]),
    ).toEqual([
      {
        contract: 'intent',
        part: undefined,
        message: 'tabs case 0: expected {"selected":1}, got {"selected":2}',
      },
    ])
  })
})
