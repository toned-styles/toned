import { describe, expect, test } from 'vitest'

import { createBehaviour, defineBehaviour, rovingFocus } from './index.ts'
import { toAttributes } from './web/index.ts'

const disclosure = defineBehaviour({
  name: 'disclosure',
  options: { open: false },
  init: (options) => ({ open: options.open }),
  intents: {
    activate: (state) => ({ open: !state.open }),
    expand: () => ({ open: true }),
    collapse: () => ({ open: false }),
  },
  parts: {
    Trigger: {
      role: 'button',
      controls: 'Panel',
      aria: (state) => ({ expanded: state.open }),
      on: { activate: 'activate' },
    },
    Panel: {
      states: (state) => ({ open: state.open }),
      hidden: (state) => !state.open,
    },
  },
})

const tabs = defineBehaviour({
  name: 'tabs',
  options: { selected: 0 },
  init: (options) => ({ selected: options.selected }),
  intents: {
    select: (_state, { item }) => ({ selected: item }),
  },
  parts: {
    List: { role: 'tablist' },
    Tab: {
      item: true,
      role: 'tab',
      focus: rovingFocus(),
      controls: 'Panel',
      aria: (state, item) => ({ selected: state.selected === item }),
      states: (state, item) => ({ current: state.selected === item }),
      on: { activate: 'select', focus: 'select' },
    },
    Panel: {
      item: true,
      role: 'tabpanel',
      labelledBy: 'Tab',
      hidden: (state, item) => state.selected !== item,
    },
  },
})

describe('kernel', () => {
  test('a part writes its role, ARIA state and behaviour states as attributes', () => {
    const instance = createBehaviour(disclosure, { id: 'faq' })
    expect(toAttributes(instance.semantics('Trigger'))).toEqual({
      'data-part': 'disclosure.Trigger',
      id: 'faq-Trigger',
      role: 'button',
      'aria-controls': 'faq-Panel',
      'aria-expanded': 'false',
    })
    expect(toAttributes(instance.semantics('Panel'))).toEqual({
      'data-part': 'disclosure.Panel',
      id: 'faq-Panel',
      hidden: '',
    })
  })

  test('an intent runs its reducer and notifies subscribers once', () => {
    const instance = createBehaviour(disclosure, { id: 'faq' })
    const seen: boolean[] = []
    instance.subscribe(() => seen.push(instance.state().open))
    instance.dispatch('activate')
    expect(seen).toEqual([true])
    expect(toAttributes(instance.semantics('Panel'))).toEqual({
      'data-part': 'disclosure.Panel',
      id: 'faq-Panel',
      'data-open': '',
    })
    expect(toAttributes(instance.semantics('Trigger'))['aria-expanded']).toBe(
      'true',
    )
  })

  test('an intent that returns the same state does not notify', () => {
    const instance = createBehaviour(disclosure, { id: 'faq', open: true })
    let calls = 0
    instance.subscribe(() => calls++)
    instance.dispatch('expand')
    expect(calls).toBe(0)
  })

  test('item parts get indexed ids and relations to the same item', () => {
    const instance = createBehaviour(tabs, { id: 't', selected: 1 })
    expect(toAttributes(instance.semantics('Tab', 1))).toEqual({
      'data-part': 'tabs.Tab',
      id: 't-Tab-1',
      role: 'tab',
      'aria-controls': 't-Panel-1',
      'aria-selected': 'true',
      'data-current': '',
      tabindex: '0',
    })
    expect(toAttributes(instance.semantics('Tab', 0))['tabindex']).toBe('-1')
    expect(toAttributes(instance.semantics('Panel', 0))).toEqual({
      'data-part': 'tabs.Panel',
      id: 't-Panel-0',
      role: 'tabpanel',
      'aria-labelledby': 't-Tab-0',
      hidden: '',
    })
  })

  test('a part event maps to its intent with the item', () => {
    const instance = createBehaviour(tabs, { id: 't' })
    instance.trigger('Tab', 'activate', 2)
    expect(instance.state().selected).toBe(2)
    instance.trigger('Panel', 'activate', 0)
    expect(instance.state().selected).toBe(2)
  })

  test('an unknown intent throws, naming the behaviour', () => {
    const instance = createBehaviour(tabs, { id: 't' })
    expect(() => instance.dispatch('explode' as 'select')).toThrow(
      /tabs has no intent "explode"/,
    )
  })

  test('a part that watches an undeclared hold throws', () => {
    expect(() =>
      defineBehaviour({
        name: 'still',
        options: {},
        init: () => ({}),
        intents: {},
        parts: { Frame: { holds: ['hover'] } },
      }),
    ).toThrow(/still.Frame watches the undeclared hold "hover"/)
  })

  test('part states see whether the instance is held', () => {
    const held = defineBehaviour({
      name: 'paused',
      options: {},
      init: () => ({}),
      intents: {},
      parts: {
        Root: {},
        Frame: { states: (_s, _i, _o, status) => ({ paused: status.held }) },
      },
      holds: ['hover'],
    })
    const instance = createBehaviour(held)
    expect(
      toAttributes(instance.semantics('Frame'))['data-paused'],
    ).toBeUndefined()
    instance.hold('hover')
    expect(toAttributes(instance.semantics('Frame'))['data-paused']).toBe('')
  })
})

const carousel = defineBehaviour({
  name: 'carousel',
  options: { every: 0, loop: true },
  init: () => ({ index: 0, was: -1 }),
  intents: {
    next: (state, { count }) => ({
      index: (state.index + 1) % count('Slide'),
      was: state.index,
    }),
    go: (state, { item }) =>
      item === state.index ? state : { index: item, was: state.index },
  },
  parts: {
    Root: { role: 'region', roleDescription: 'carousel' },
    Slide: {
      item: true,
      states: (state, item) => ({
        current: state.index === item,
        was: state.was === item,
      }),
    },
    Dot: {
      item: true,
      role: 'button',
      aria: (state, item) => ({ current: state.index === item }),
      states: (state, item) => ({ current: state.index === item }),
      on: { activate: 'go' },
    },
  },
  holds: ['hover', 'focus', 'hidden', 'offscreen'],
  advance: {
    intent: 'next',
    every: (options) => options.every,
    on: { part: 'Dot', event: 'animationend' },
  },
})

describe('holds and time', () => {
  test('a hold writes data-held on the root and lifts when every reason is released', () => {
    const instance = createBehaviour(carousel, { id: 'c' })
    instance.hold('hover')
    instance.hold('focus')
    expect(toAttributes(instance.semantics('Root'))['data-held']).toBe('')
    instance.release('hover')
    expect(instance.held()).toEqual(['focus'])
    instance.release('focus')
    expect(
      toAttributes(instance.semantics('Root'))['data-held'],
    ).toBeUndefined()
  })

  test('a hold the behaviour does not declare throws', () => {
    const instance = createBehaviour(carousel, { id: 'c' })
    expect(() => instance.hold('scroll' as 'hover')).toThrow(
      /carousel does not hold for "scroll"/,
    )
  })

  test('elapsed time advances on the declared period and not while held', () => {
    const instance = createBehaviour(carousel, { id: 'c', every: 1000 })
    instance.count('Slide', 3)
    instance.elapse(999)
    expect(instance.state().index).toBe(0)
    instance.elapse(1)
    expect(instance.state()).toEqual({ index: 1, was: 0 })
    instance.hold('offscreen')
    instance.elapse(5000)
    expect(instance.state().index).toBe(1)
    instance.release('offscreen')
    instance.elapse(1000)
    expect(instance.state().index).toBe(2)
  })

  test('a held behaviour ignores the part event that would advance it', () => {
    const instance = createBehaviour(carousel, { id: 'c' })
    instance.count('Slide', 3)
    instance.hold('hover')
    instance.trigger('Dot', 'animationend', 0)
    expect(instance.state().index).toBe(0)
    instance.trigger('Dot', 'activate', 2)
    expect(instance.state().index).toBe(2)
  })

  test('the advance event only counts on the current item', () => {
    const instance = createBehaviour(carousel, { id: 'c' })
    instance.count('Slide', 3)
    instance.trigger('Dot', 'animationend', 1)
    expect(instance.state().index).toBe(0)
    instance.trigger('Dot', 'animationend', 0)
    expect(instance.state().index).toBe(1)
  })
})
