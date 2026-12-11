import { describe, expect, test } from 'vitest'

import { focusable, rovingFocus } from './focus.ts'
import { createBehaviour, defineBehaviour } from './index.ts'

const list = (focus: ReturnType<typeof rovingFocus> | typeof focusable) =>
  defineBehaviour({
    name: 'list',
    options: { selected: -1 },
    init: (options) => ({ selected: options.selected }),
    intents: { select: (_state, { item }) => ({ selected: item }) },
    parts: {
      Item: {
        item: true,
        role: 'option',
        focus,
        aria: (state, item) => ({ selected: state.selected === item }),
      },
    },
  })

describe('focus helpers', () => {
  test('a roving tab stop sits on the selected item before anything has focus', () => {
    const instance = createBehaviour(list(rovingFocus()), { selected: 2 })
    expect(instance.semantics('Item', 2).tabStop).toBe(true)
    expect(instance.semantics('Item', 0).tabStop).toBe(false)
  })

  test('a roving tab stop falls back to the first item, then follows focus', () => {
    const instance = createBehaviour(list(rovingFocus()))
    expect(instance.semantics('Item', 0).tabStop).toBe(true)
    instance.focused('Item', 3)
    expect(instance.semantics('Item', 3).tabStop).toBe(true)
    expect(instance.semantics('Item', 0).tabStop).toBe(false)
  })

  test('a roving tab stop carries the arrows that move it', () => {
    expect(rovingFocus().orientation).toBe('horizontal')
    expect(rovingFocus({ orientation: 'both' }).orientation).toBe('both')
  })

  test('a focusable part is always a tab stop', () => {
    const instance = createBehaviour(list(focusable))
    expect(instance.semantics('Item', 4).tabStop).toBe(true)
  })

  test('a part without a focus helper is no tab stop', () => {
    const plain = defineBehaviour({
      name: 'plain',
      options: {},
      init: () => ({}),
      intents: {},
      parts: { Root: {} },
    })
    expect(createBehaviour(plain).semantics('Root').tabStop).toBeUndefined()
  })
})

describe('web attributes', () => {
  test('the kernel writes no web attributes; the web host owns them', () => {
    const instance = createBehaviour(list(focusable))
    expect('attributes' in instance).toBe(false)
  })
})
