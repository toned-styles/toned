import { expect, test } from 'vitest'

import { parseStylesheet } from './css.ts'

test('every declaration keeps its rule, at-rules, value and line', () => {
  const css = `:root { --ink: #1E1B19; }
/* a comment; with { braces } */
.btn { display: inline-flex; background: url("a;b.png") center / 100% no-repeat }
@media (max-width: 640px) {
  .btn { height: 42px !important; }
  @supports (backdrop-filter: blur(1px)) { .nav { backdrop-filter: blur(14px) } }
}`
  const { rules, declarations } = parseStylesheet(css, {
    origin: 'style:1',
    line: 10,
  })
  expect(
    declarations.map((d) => [
      d.selector,
      d.property,
      d.value,
      d.important,
      d.atRules,
      d.line,
    ]),
  ).toEqual([
    [':root', '--ink', '#1E1B19', false, [], 10],
    ['.btn', 'display', 'inline-flex', false, [], 12],
    [
      '.btn',
      'background',
      'url("a;b.png") center / 100% no-repeat',
      false,
      [],
      12,
    ],
    ['.btn', 'height', '42px', true, ['@media (max-width: 640px)'], 14],
    [
      '.nav',
      'backdrop-filter',
      'blur(14px)',
      false,
      ['@media (max-width: 640px)', '@supports (backdrop-filter: blur(1px))'],
      15,
    ],
  ])
  expect(rules).toHaveLength(4)
  expect(new Set(declarations.map((d) => d.id)).size).toBe(5)
})

test('keyframes and font-face blocks are rules of their own kind', () => {
  const { rules, declarations } = parseStylesheet(
    `@keyframes ping { 0% { opacity: .7 } 100% { opacity: 0; transform: scale(1.18) } }
@font-face { font-family: X; src: url(x.woff2) }`,
    { origin: 'style:1', line: 1 },
  )
  expect(rules.map((r) => [r.kind, r.selector, r.atRules])).toEqual([
    ['keyframes', '0%', ['@keyframes ping']],
    ['keyframes', '100%', ['@keyframes ping']],
    ['font-face', '@font-face', []],
  ])
  expect(declarations).toHaveLength(5)
})

test('nested rules resolve & against the parent selector', () => {
  const { declarations } = parseStylesheet(
    `.a { color: red; &:hover { color: blue } .b { gap: 2px } }`,
    {
      origin: 'style:1',
      line: 1,
    },
  )
  expect(declarations.map((d) => [d.selector, d.property])).toEqual([
    ['.a', 'color'],
    ['.a:hover', 'color'],
    ['.a .b', 'gap'],
  ])
})

test('inline style attributes parse as declarations', () => {
  const { declarations } = parseStylesheet('padding-top:0; color: var(--ink)', {
    origin: 'inline',
    line: 3,
    inline: '<section#app>',
  })
  expect(declarations.map((d) => [d.selector, d.property, d.value])).toEqual([
    ['<section#app>', 'padding-top', '0'],
    ['<section#app>', 'color', 'var(--ink)'],
  ])
})

test('a selector list that sets animation properties is a rule per selector', () => {
  const { rules, declarations } = parseStylesheet(
    `.a, .b::before { animation-fill-mode: both; color: red }
.c, .d { color: blue }`,
    { origin: 'style:0', line: 1 },
  )
  expect(rules.map((rule) => rule.selector)).toEqual([
    '.a',
    '.b::before',
    '.c, .d',
  ])
  expect(rules.map((rule) => rule.list)).toEqual([
    '.a, .b::before',
    '.a, .b::before',
    undefined,
  ])
  expect(
    declarations.map((d) => [d.selector, d.property, d.line, d.ruleId]),
  ).toEqual([
    ['.a', 'animation-fill-mode', 1, 0],
    ['.a', 'color', 1, 0],
    ['.b::before', 'animation-fill-mode', 1, 1],
    ['.b::before', 'color', 1, 1],
    ['.c, .d', 'color', 2, 2],
  ])
})

test('a font shorthand reads as the longhands it sets, so its weight and style survive', () => {
  const { declarations } = parseStylesheet(
    `.btn { font: 500 16px/1 var(--sans) }
.em { font: italic 600 clamp(1rem, 2vw, 2rem) "Inter Tight", sans-serif }
.plain { font: 14px system-ui }
.keep { font: inherit }`,
    { origin: 'style:1', line: 1 },
  )
  const of = (selector: string) =>
    declarations
      .filter((d) => d.selector === selector)
      .map((d) => `${d.property}: ${d.value}`)
  expect(of('.btn')).toEqual([
    'font-style: normal',
    'font-weight: 500',
    'font-size: 16px',
    'line-height: 1',
    'font-family: var(--sans)',
  ])
  expect(of('.em')).toEqual([
    'font-style: italic',
    'font-weight: 600',
    'font-size: clamp(1rem, 2vw, 2rem)',
    'line-height: normal',
    'font-family: "Inter Tight", sans-serif',
  ])
  expect(of('.plain')).toContain('font-weight: normal')
  expect(of('.keep')).toEqual(['font: inherit'])
  expect(new Set(declarations.map((d) => d.id)).size).toBe(declarations.length)
})
