/**
 * The behaviours toned ships. Each one is plain data for the kernel, so a
 * site can copy one and change it rather than wrap it.
 *
 * @module families
 */
import { toggledKeys } from '../collection/index.ts'
import { rovingFocus } from '../focus.ts'
import { defineBehaviour } from '../kernel.ts'

/** A trigger that shows and hides a panel. */
export const disclosure = /* @__PURE__ */ defineBehaviour({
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
      states: (state) => ({ open: state.open }),
      on: { activate: 'activate' },
    },
    Panel: {
      states: (state) => ({ open: state.open }),
      hidden: (state) => !state.open,
    },
  },
})

/** Tabs with one tab stop; arrows move it and select as they go. */
export const tabs = /* @__PURE__ */ defineBehaviour({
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

/** Radios with one tab stop; arrows on both axes check as they go. */
export const radioGroup = /* @__PURE__ */ defineBehaviour({
  name: 'radio-group',
  options: { checked: -1 },
  init: (options) => ({ checked: options.checked }),
  intents: {
    check: (_state, { item }) => ({ checked: item }),
  },
  parts: {
    Root: { role: 'radiogroup' },
    Radio: {
      item: true,
      role: 'radio',
      focus: rovingFocus({ orientation: 'both' }),
      aria: (state, item) => ({ checked: state.checked === item }),
      states: (state, item) => ({ current: state.checked === item }),
      on: { activate: 'check', focus: 'check' },
    },
  },
})

/** Toggle buttons with one tab stop; arrows move focus without pressing. */
export const toggleGroup = /* @__PURE__ */ defineBehaviour({
  name: 'toggle-group',
  options: { pressed: [] as readonly number[], multiple: true },
  init: (options) => ({ pressed: options.pressed }),
  intents: {
    toggle: (state, { item, options }) => {
      const key = String(item)
      const keys = state.pressed.map(String)
      const next = options.multiple
        ? toggledKeys(keys, key).map(Number)
        : state.pressed.includes(item)
          ? []
          : [item]
      return { pressed: next.sort((a, b) => a - b) }
    },
  },
  parts: {
    Root: { role: 'group' },
    Item: {
      item: true,
      focus: rovingFocus(),
      aria: (state, item) => ({ pressed: state.pressed.includes(item) }),
      states: (state, item) => ({ current: state.pressed.includes(item) }),
      on: { activate: 'toggle' },
    },
  },
})

/**
 * Slides that advance on their own. A dot's fill animation is the timer by
 * default: when it ends on the current dot the next slide shows, so CSS owns
 * the duration and pausing it pauses the carousel. `every` sets a clock period
 * instead, for slides without a timed part.
 */
export const carousel = /* @__PURE__ */ defineBehaviour({
  name: 'carousel',
  options: { start: 0, every: 0, loop: true },
  init: (options) => ({ index: options.start, was: -1 }),
  intents: {
    next: (state, { count, options }) => {
      const total = count('Slide')
      if (total === 0) return state
      if (!options.loop && state.index === total - 1) return state
      return { index: (state.index + 1) % total, was: state.index }
    },
    prev: (state, { count, options }) => {
      const total = count('Slide')
      if (total === 0) return state
      if (!options.loop && state.index === 0) return state
      return { index: (state.index - 1 + total) % total, was: state.index }
    },
    go: (state, { item }) =>
      item === state.index ? state : { index: item, was: state.index },
  },
  parts: {
    Root: { role: 'region', roleDescription: 'carousel' },
    Slide: {
      item: true,
      roleDescription: 'slide',
      states: (state, item) => ({
        current: state.index === item,
        was: state.was === item,
      }),
    },
    Dot: {
      item: true,
      controls: 'Slide',
      aria: (state, item) => ({ current: state.index === item }),
      states: (state, item) => ({
        current: state.index === item,
        done: item < state.index,
      }),
      on: { activate: 'go' },
    },
    Next: { on: { activate: 'next' } },
    Prev: { on: { activate: 'prev' } },
  },
  holds: ['hover', 'focus', 'hidden', 'offscreen', 'reduced-motion'],
  advance: {
    intent: 'next',
    every: (options) => options.every,
    on: { part: 'Dot', event: 'animationend' },
  },
})

/** Parts that take an `in` state the first time they scroll into view. */
export const reveal = /* @__PURE__ */ defineBehaviour({
  name: 'reveal',
  options: {},
  init: () => ({ seen: [] as readonly number[] }),
  intents: {
    reveal: (state, { item }) =>
      state.seen.includes(item) ? state : { seen: [...state.seen, item] },
  },
  parts: {
    Item: {
      item: true,
      states: (state, item) => ({ in: state.seen.includes(item) }),
      on: { visible: 'reveal' },
    },
  },
})
