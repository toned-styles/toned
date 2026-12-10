import { expect, test } from 'vitest'

import type { Rules, Sources } from './structure.ts'
import { tokenRules } from './tokens.ts'
import type { Outcome } from './vocabulary.ts'

const tokens = (rules: Rules, outcomes: Record<string, Outcome>) => {
  const sources: Sources = new WeakMap()
  const ids = new Map<number, Outcome>()
  let next = 0
  const index = (node: Rules) => {
    const from = new Map<string, number>()
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'object') index(value)
      else if (outcomes[key]) {
        from.set(key, next)
        ids.set(next++, outcomes[key]!)
      }
    }
    sources.set(node, from)
  }
  index(rules)
  return tokenRules(rules, sources, (id) => ids.get(id), new Set(['--d']))
}

test('a shorthand outcome is its props in order, a token holding spaces kept whole', () => {
  expect(
    tokens(
      { padding: 'calc(var(--pt) + 4px) 18px 18px 26px' },
      {
        padding: {
          kind: 'token',
          prop: 'paddingTop + paddingBottom + paddingRight + paddingLeft',
          token: 'calc(var(--pt) + 4px) 4.5 4.5 6.5',
        },
      },
    ),
  ).toEqual({
    paddingTop: 'calc(var(--pt) + 4px)',
    paddingBottom: 4.5,
    paddingRight: 4.5,
    paddingLeft: 6.5,
  })
})

test('a space, margin or edge step is the number the site scale holds, a keyword or length kept', () => {
  expect(
    tokens(
      {
        gap: '28px',
        height: '72px',
        marginTop: '-8px',
        top: '28px',
        left: '50%',
        width: 'auto',
        paddingY: '10px',
      },
      {
        gap: { kind: 'token', prop: 'gap', token: '7' },
        height: { kind: 'token', prop: 'height', token: '18' },
        marginTop: { kind: 'token', prop: 'marginTop', token: '-2' },
        top: { kind: 'token', prop: 'top', token: '7' },
        left: { kind: 'token', prop: 'left', token: '50%' },
        width: { kind: 'token', prop: 'width', token: 'auto' },
        paddingY: { kind: 'token', prop: 'paddingY', token: '2.5' },
      },
    ),
  ).toEqual({
    gap: 7,
    height: 18,
    marginTop: -2,
    top: 7,
    left: '50%',
    width: 'auto',
    paddingY: 2.5,
  })
})

test('a shared type role is written once, a number parameter as a number, contexts kept', () => {
  expect(
    tokens(
      {
        $context: 'hero',
        fontSize: '48px',
        lineHeight: '1.1',
        '--d': '2',
        ':hover': { color: '#000' },
      },
      {
        fontSize: { kind: 'token', prop: 'typeRole', token: 'type-1' },
        lineHeight: { kind: 'token', prop: 'typeRole', token: 'type-1' },
        '--d': { kind: 'token', prop: '--d', token: '2' },
        color: { kind: 'token', prop: 'textColor', token: 'ink' },
      },
    ),
  ).toEqual({
    $context: 'hero',
    typeRole: 'type-1',
    '--d': 2,
    ':hover': { textColor: 'ink' },
  })
})

test('a value with no token outcome is an error naming where it sits', () => {
  expect(() =>
    tokens(
      { ':hover': { float: 'left' } },
      { float: { kind: 'structural', reason: 'x' } },
    ),
  ).toThrow(':hover float: left has no token outcome (structural: x)')
})

test('a vendor pseudo-element is the site bridge that names it, with its raw values', () => {
  expect(
    tokens(
      {
        overflowX: 'auto',
        '::-webkit-scrollbar': { display: 'none' },
        '@max-640': {
          '::-webkit-details-marker': { display: 'none' },
          '::placeholder': { color: '#8a8a8a' },
        },
      },
      { overflowX: { kind: 'token', prop: 'overflowX', token: 'auto' } },
    ),
  ).toEqual({
    overflowX: 'auto',
    $bridge: { scrollbar: { display: 'none' } },
    '@max-640': {
      $bridge: {
        'details-marker': { display: 'none' },
        placeholder: { color: '#8a8a8a' },
      },
    },
  })
})

test('a vendor pseudo-element the site declares no bridge for stops the import', () => {
  expect(() =>
    tokens({ '::-webkit-search-cancel-button': { display: 'none' } }, {}),
  ).toThrow(/no site bridge.*placeholder, scrollbar, details-marker/)
})

test('a pseudo element toned draws is a block of its own, not a bridge', () => {
  expect(
    tokens(
      {
        '::scroll-button(*)': {
          opacity: '0',
          ':disabled': { opacity: '.35' },
        },
      },
      { opacity: { kind: 'token', prop: 'opacity', token: '0' } },
    ),
  ).toEqual({
    '::scroll-button(*)': { opacity: '0', ':disabled': { opacity: '0' } },
  })
})

test('a bridge property the site does not declare stops the import', () => {
  expect(() => tokens({ '::-webkit-scrollbar': { width: '0' } }, {})).toThrow(
    /the scrollbar bridge styles display, not width/,
  )
})
