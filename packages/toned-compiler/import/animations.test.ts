import { expect, test } from 'vitest'

import { brandAnimations, parseAnimation } from './animations.ts'
import { parseStylesheet } from './css.ts'
import type { Use } from './vocabulary.ts'

/** Targets a rule applies to under no condition. */
const always = (targets: readonly string[]) =>
  new Map(targets.map((target) => [target, [[]]]))

const read = (css: string) => {
  const { rules, declarations } = parseStylesheet(css, {
    origin: 'style:0',
    line: 1,
  })
  const uses: Use[] = declarations
    .filter((d) => d.kind === 'style' && !d.important)
    .map((d) => ({
      id: d.id,
      property: d.property.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()),
      value: d.value,
      rule: d.ruleId,
    }))
  const id = (selector: string) =>
    declarations.find((d) => d.selector === selector)!.id
  return {
    result: brandAnimations({ rules, uses, valueOf: (d) => d.value }),
    id,
  }
}

test('parseAnimation reads the shorthand in any order', () => {
  expect(
    parseAnimation('rise .6s cubic-bezier(.2,.7,.1,1) 200ms both'),
  ).toEqual({
    name: 'rise',
    duration: 600,
    easing: 'cubic-bezier(.2,.7,.1,1)',
    delay: 200,
    fillMode: 'both',
  })
  expect(parseAnimation('infinite linear spin 2s alternate')).toEqual({
    name: 'spin',
    duration: 2000,
    easing: 'linear',
    iterations: 'infinite',
    direction: 'alternate',
  })
  expect(parseAnimation('wkd 7s steps(1, end) 3')).toMatchObject({
    easing: 'steps(1, end)',
    iterations: 3,
  })
  expect(parseAnimation('a 1s, b 2s')).toBeUndefined()
})

test('keyframes and the animations that run them become brand animations; each use is a token', () => {
  const { result, id } = read(`
    @keyframes rise { from { opacity: 0; translate: 0 8px } to { opacity: 1; translate: none } }
    @keyframes spin { to { rotate: 1turn } }
    .a { animation: rise .6s ease-out both }
    .b { animation: rise .9s ease-out .2s both }
    .c { animation: rise .6s linear }
    .d { animation: spin 2s linear infinite }
    .e { animation: gone 1s }
    .f { animation: none }
    @media (prefers-reduced-motion: reduce) { .d { animation: none } }
  `)
  expect(result.animations).toEqual({
    rise: {
      keyframes: {
        from: { opacity: '0', translate: '0 8px' },
        to: { opacity: '1', translate: 'none' },
      },
      duration: 600,
      easing: 'ease-out',
      fillMode: 'both',
      reducedMotion: 'keep',
    },
    'rise-2': {
      keyframes: {
        from: { opacity: '0', translate: '0 8px' },
        to: { opacity: '1', translate: 'none' },
      },
      duration: 600,
      easing: 'linear',
      reducedMotion: 'keep',
    },
    spin: {
      keyframes: { to: { rotate: '1turn' } },
      duration: 2000,
      easing: 'linear',
      iterations: 'infinite',
      reducedMotion: 'none',
    },
  })
  expect(result.outcomes.get(id('.a'))).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'rise',
  })
  expect(result.outcomes.get(id('.b'))).toEqual({
    kind: 'token',
    prop: 'animation + duration + delay',
    token: 'rise 900 200',
  })
  expect(result.outcomes.get(id('.c'))).toMatchObject({ token: 'rise-2' })
  expect(result.outcomes.get(id('.e'))).toEqual({
    kind: 'raw',
    reason: 'no @keyframes gone on the page',
  })
  expect(result.outcomes.get(id('.f'))).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'none',
  })
})

test('a page that stops every animation under reduced motion gives each one reducedMotion none', () => {
  const { result } = read(`
    @keyframes rise { to { opacity: 1 } }
    .a { animation: rise 1s }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important } }
  `)
  expect(result.animations['rise']?.reducedMotion).toBe('none')
})

test('a `*` stop reaches elements, not their pseudo-elements: an animation only a pseudo-element plays keeps running', () => {
  const { result } = read(`
    @keyframes rise { to { opacity: 1 } }
    @keyframes breathe { to { scale: 2 } }
    .a { animation: rise 1s }
    .hs::after { content: ''; animation: breathe 2.8s infinite }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important } }
  `)
  expect(result.animations['rise']?.reducedMotion).toBe('none')
  expect(result.animations['breathe']?.reducedMotion).toBe('keep')
})

test('animation longhands join the animation that plays on the same elements: a scroll timeline, its fill and easing', () => {
  const { rules, declarations } = parseStylesheet(
    `
    @keyframes zoom { to { scale: .9 } }
    @keyframes dim { to { opacity: .5 } }
    @supports (animation-timeline: scroll()) {
      @media (prefers-reduced-motion: no-preference) {
        .a, .b, .c, .e { animation-timing-function: linear; animation-fill-mode: both; animation-timeline: scroll(root) }
        .a { animation-name: zoom }
        .c { animation: none }
        .b { animation: dim linear both; animation-timeline: scroll(root) }
      }
    }
    .d { animation: dim 1s linear both }
  `,
    { origin: 'style:0', line: 1 },
  )
  const uses: Use[] = declarations.map((d) => ({
    id: d.id,
    property: d.property.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()),
    value: d.value,
    rule: d.ruleId,
  }))
  // Each selector stands for the element it matches.
  const selectorOf = new Map(rules.map((r) => [r.id, r.selector]))
  const elementsOf = (rule: number) =>
    always((selectorOf.get(rule) ?? '').split(',').map((s) => s.trim()))
  const result = brandAnimations({
    rules,
    uses,
    valueOf: (d) => d.value,
    elementsOf,
  })
  expect(result.animations).toEqual({
    zoom: {
      keyframes: { to: { scale: '.9' } },
      easing: 'linear',
      fillMode: 'both',
      timeline: 'scroll(root)',
      reducedMotion: 'none',
    },
    dim: {
      keyframes: { to: { opacity: '.5' } },
      easing: 'linear',
      fillMode: 'both',
      timeline: 'scroll(root)',
      reducedMotion: 'none',
    },
    'dim-2': {
      keyframes: { to: { opacity: '.5' } },
      duration: 1000,
      easing: 'linear',
      fillMode: 'both',
      reducedMotion: 'keep',
    },
  })
  const outcome = (selector: string, property: string) =>
    result.outcomes.get(
      declarations.find(
        (d) => d.selector === selector && d.property === property,
      )!.id,
    )
  expect(outcome('.a', 'animation-name')).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'zoom',
  })
  // The grouped longhands are carried by the animation they shape, and
  // write no key: .e, which plays nothing, does not start playing zoom.
  // .b's shorthand comes later and sets its own, and .c plays none.
  expect(outcome('.a', 'animation-timeline')).toEqual({
    kind: 'carried',
    reason: 'carried by the brand animation zoom',
  })
  for (const selector of ['.c', '.e'])
    expect(outcome(selector, 'animation-timeline')).toEqual({
      kind: 'carried',
      reason: 'no animation plays where it applies',
    })
  const [shared, own] = declarations.filter(
    (d) => d.selector === '.b' && d.property === 'animation-timeline',
  )
  expect(result.outcomes.get(shared!.id)).toEqual({
    kind: 'carried',
    reason: 'a later animation shorthand resets it',
  })
  expect(result.outcomes.get(own!.id)).toEqual({
    kind: 'carried',
    reason: 'carried by the brand animation dim',
  })
  expect(outcome('.b', 'animation')).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'dim',
  })
})

test('a keyframe declaration is carried by the brand animations its keyframes become', () => {
  const { rules, declarations } = parseStylesheet(
    `
    @keyframes rise { from { opacity: 0 } to { opacity: 1 } }
    @keyframes idle { to { rotate: 1turn } }
    .a { animation: rise .6s both }
    .b { animation: rise .9s linear both }
  `,
    { origin: 'style:0', line: 1 },
  )
  const uses: Use[] = declarations
    .filter((d) => d.kind === 'style')
    .map((d) => ({
      id: d.id,
      property: d.property,
      value: d.value,
      rule: d.ruleId,
    }))
  const { outcomes } = brandAnimations({ rules, uses, valueOf: (d) => d.value })
  const frame = (value: string) =>
    outcomes.get(declarations.find((d) => d.value === value)!.id)
  expect(frame('0')).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'rise rise-2',
  })
  expect(frame('1turn')).toBeUndefined()
})

test('a bare animation-name keeps the timing an earlier shorthand gave the same element, and a longhand the animations carry emits nothing', () => {
  const { rules, declarations } = parseStylesheet(
    `
    @keyframes rise { from { translate: 0 .35em } }
    @keyframes sharp { from { opacity: 0 } }
    @keyframes soft { from { opacity: 0 } 45% { opacity: .9 } to { opacity: 0 } }
    .say > span, .say > span > span { animation: rise linear both; animation-timeline: scroll(root) }
    .say > span > span { animation-name: sharp }
    .say > span > span + span { animation-name: soft }
  `,
    { origin: 'style:0', line: 1 },
  )
  const uses: Use[] = declarations.map((d) => ({
    id: d.id,
    property: d.property.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()),
    value: d.value,
    rule: d.ruleId,
  }))
  // The outer span, the inner spans, and the second inner span.
  const matches: Record<string, string[]> = {
    '.say > span': ['outer'],
    '.say > span > span': ['inner', 'second'],
    '.say > span > span + span': ['second'],
  }
  const selectorOf = new Map(rules.map((r) => [r.id, r.selector]))
  const result = brandAnimations({
    rules,
    uses,
    valueOf: (d) => d.value,
    elementsOf: (rule) => always(matches[selectorOf.get(rule) ?? ''] ?? []),
  })
  for (const name of ['rise', 'sharp', 'soft'])
    expect(result.animations[name]).toMatchObject({
      easing: 'linear',
      fillMode: 'both',
      timeline: 'scroll(root)',
    })
  const outcome = (selector: string, property: string) =>
    result.outcomes.get(
      declarations.find(
        (d) => d.selector === selector && d.property === property,
      )!.id,
    )
  expect(outcome('.say > span > span', 'animation-name')).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'sharp',
  })
  // Every animation that plays where the timeline applies carries it.
  expect(outcome('.say > span', 'animation-timeline')).toEqual({
    kind: 'carried',
    reason: 'carried by the brand animation rise',
  })
  expect(outcome('.say > span > span', 'animation-timeline')).toEqual({
    kind: 'carried',
    reason: 'carried by the brand animations rise, sharp, soft',
  })
})

test('a longhand on some of the elements an animation plays on is that animation with the longhand, on them', () => {
  const { rules, declarations } = parseStylesheet(
    `
    @keyframes on { from, to { opacity: 1 } }
    @keyframes call { from, to { color: red } }
    @keyframes dot { from, to { background: red } }
    .img, .li, .li::before { animation-timing-function: linear; animation-fill-mode: none; animation-timeline: --turn }
    .img { animation-name: on }
    .li { animation-name: call }
    .li::before { animation-name: dot }
    .img:first-child { animation-fill-mode: backwards }
    .li:last-child, .li:last-child::before { animation-fill-mode: forwards }
  `,
    { origin: 'style:0', line: 1 },
  )
  const uses: Use[] = declarations.map((d) => ({
    id: d.id,
    property: d.property.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()),
    value: d.value,
    rule: d.ruleId,
  }))
  const matches: Record<string, string[]> = {
    '.img': ['i1', 'i2'],
    '.img:first-child': ['i1'],
    '.li': ['l1', 'l2'],
    '.li::before': ['l1::before', 'l2::before'],
    '.li:last-child': ['l2'],
    '.li:last-child::before': ['l2::before'],
  }
  const selectorOf = new Map(rules.map((r) => [r.id, r.selector]))
  const result = brandAnimations({
    rules,
    uses,
    valueOf: (d) => d.value,
    elementsOf: (rule) => always(matches[selectorOf.get(rule) ?? ''] ?? []),
  })
  const scroll = { easing: 'linear', timeline: '--turn', reducedMotion: 'keep' }
  expect(result.animations).toEqual({
    on: { keyframes: { 'from, to': { opacity: '1' } }, ...scroll },
    call: { keyframes: { 'from, to': { color: 'red' } }, ...scroll },
    dot: { keyframes: { 'from, to': { background: 'red' } }, ...scroll },
    'on-2': {
      keyframes: { 'from, to': { opacity: '1' } },
      ...scroll,
      fillMode: 'backwards',
    },
    'call-2': {
      keyframes: { 'from, to': { color: 'red' } },
      ...scroll,
      fillMode: 'forwards',
    },
    'dot-2': {
      keyframes: { 'from, to': { background: 'red' } },
      ...scroll,
      fillMode: 'forwards',
    },
  })
  const outcome = (selector: string, property: string) =>
    result.outcomes.get(
      declarations.find(
        (d) => d.selector === selector && d.property === property,
      )!.id,
    )
  expect(outcome('.img:first-child', 'animation-fill-mode')).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'on-2',
  })
  expect(outcome('.li:last-child', 'animation-fill-mode')).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'call-2',
  })
  expect(outcome('.li:last-child::before', 'animation-fill-mode')).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'dot-2',
  })
  expect(outcome('.li::before', 'animation-timeline')).toEqual({
    kind: 'carried',
    reason: 'carried by the brand animations dot, dot-2',
  })
})
