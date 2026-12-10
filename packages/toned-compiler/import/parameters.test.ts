import { expect, test } from 'vitest'

import { brandParameters } from './parameters.ts'
import type { Use } from './vocabulary.ts'

const use = (
  id: number,
  property: string,
  value: string,
  runtime?: string[],
): Use => ({
  id,
  property,
  value,
  rule: id,
  ...(runtime ? { runtime } : {}),
})

test('custom properties the page sets on elements become typed parameters', () => {
  const { parameters, outcomes } = brandParameters([
    use(1, '--i', '0'),
    use(2, '--i', '3'),
    use(3, '--i', '.5'),
    use(4, '--tint', '#F4D9CF'),
    use(5, '--tint', '#E9C9B8'),
    use(6, '--tint', '#F4D9CF'),
    use(7, '--w', 'calc(var(--wrap) * 2)', ['--wrap']),
    use(8, 'opacity', '0'),
  ])
  expect(parameters).toEqual({
    '--i': 'number',
    '--tint': ['#F4D9CF', '#E9C9B8'],
  })
  expect(outcomes.get(2)).toEqual({ kind: 'token', prop: '--i', token: '3' })
  expect(outcomes.get(3)).toEqual({ kind: 'token', prop: '--i', token: '.5' })
  expect(outcomes.get(5)).toEqual({
    kind: 'token',
    prop: '--tint',
    token: '#E9C9B8',
  })
  expect(outcomes.has(7)).toBe(false)
  expect(outcomes.has(8)).toBe(false)
})

test('a value that reads a runtime variable stays raw; the rest still form the list', () => {
  const { parameters, outcomes } = brandParameters([
    use(1, '--x', '4px'),
    use(2, '--x', 'var(--p)', ['--p']),
  ])
  expect(parameters).toEqual({ '--x': ['4px'] })
  expect(outcomes.has(1)).toBe(true)
  expect(outcomes.has(2)).toBe(false)
})

test('a property a script also sets is a parameter only when it is a number', () => {
  const { parameters } = brandParameters(
    [use(1, '--i', '0'), use(2, '--i', '2'), use(3, '--s', '4px')],
    new Set(['--i', '--s']),
  )
  expect(parameters).toEqual({ '--i': 'number' })
})
