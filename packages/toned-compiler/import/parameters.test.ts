import { expect, test } from 'vitest'

import { parseStylesheet, type SourceRule } from './css.ts'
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
    '--w': ['calc(var(--wrap) * 2)'],
  })
  expect(outcomes.get(2)).toEqual({ kind: 'token', prop: '--i', token: '3' })
  expect(outcomes.get(3)).toEqual({ kind: 'token', prop: '--i', token: '.5' })
  expect(outcomes.get(5)).toEqual({
    kind: 'token',
    prop: '--tint',
    token: '#E9C9B8',
  })
  expect(outcomes.has(8)).toBe(false)
})

test('a value that reads a runtime variable is listed as written: the browser reads the variable where the class applies', () => {
  const { parameters, outcomes } = brandParameters([
    use(1, '--x', '4px'),
    use(2, '--x', 'var(--p)', ['--p']),
    use(3, '--c', '#0000 calc(var(--r) - .75px), #191614 var(--r)', ['--r']),
  ])
  expect(parameters).toEqual({
    '--x': ['4px', 'var(--p)'],
    '--c': ['#0000 calc(var(--r) - .75px), #191614 var(--r)'],
  })
  expect(outcomes.get(2)).toEqual({
    kind: 'token',
    prop: '--x',
    token: 'var(--p)',
  })
})

test('a parameter lists the values the stylesheet gives; a script writes outside the brand', () => {
  const { parameters, outcomes } = brandParameters([
    use(1, '--i', '0'),
    use(2, '--i', '2'),
    use(3, '--s', '4px'),
  ])
  expect(parameters).toEqual({ '--i': 'number', '--s': ['4px'] })
  expect(outcomes.get(3)).toEqual({ kind: 'token', prop: '--s', token: '4px' })
})

test('an @property rule registers its parameter, so the browser interpolates it', () => {
  const rule = (id: number, name: string, body: string): SourceRule => {
    const { rules } = parseStylesheet(`@property ${name} { ${body} }`, {
      origin: 'style:0',
      line: 1,
      firstId: id * 10,
      firstRuleId: id,
    })
    return rules[0]!
  }
  const paper = rule(
    1,
    '--paper',
    "syntax: '<color>'; inherits: true; initial-value: #F7F4EF",
  )
  const lift = rule(
    2,
    '--lift',
    "syntax: '<number>'; inherits: false; initial-value: 0",
  )
  const { parameters, outcomes } = brandParameters(
    [use(1, '--paper', '#F3F3F1'), use(2, '--paper', '#F9F4EA')],
    [paper, lift],
  )
  expect(parameters).toEqual({
    '--paper': {
      syntax: '<color>',
      initial: '#F7F4EF',
      inherits: true,
      values: ['#F3F3F1', '#F9F4EA'],
    },
    '--lift': { syntax: '<number>', initial: '0', inherits: false },
  })
  for (const declaration of [...paper.declarations, ...lift.declarations])
    expect(outcomes.get(declaration.id)?.kind).toBe('token')
})

test('an @property rule the brand cannot hold stops the import', () => {
  const { rules } = parseStylesheet(
    "@property --x { syntax: '<image>'; inherits: true; initial-value: none }",
    { origin: 'style:0', line: 1 },
  )
  expect(() => brandParameters([], rules)).toThrow(
    /@property --x: syntax '<image>' is not one a site registers/,
  )
})
