import { describe, expect, test } from 'vitest'

import { resolveConfiguredToken } from './resolve.ts'

const tokens = {} as never
const step = (value: number | string) => ({
  gap: typeof value === 'number' ? `${value / 4}rem` : value,
})

describe('a token resolves only the values it takes', () => {
  test('a closed token refuses a value it does not list, naming the number a numeral meant', () => {
    const gap = { values: [4, 7, 'auto'] as const, resolve: step }
    expect(resolveConfiguredToken(gap, 7, tokens)).toEqual({ gap: '1.75rem' })
    expect(() => resolveConfiguredToken(gap, '7', tokens)).toThrow(
      /"7" is not a value of this token.*Write the number 7, not the string/,
    )
    expect(() => resolveConfiguredToken(gap, 'wide', tokens)).toThrow(
      /"wide" is not a value of this token/,
    )
  })

  test('an open token takes its kind of input: a boxed sentinel, dynamic, or no list', () => {
    const anyString = { values: [4, new String()], resolve: step }
    expect(resolveConfiguredToken(anyString, '50%', tokens)).toEqual({
      gap: '50%',
    })
    const anyNumber = {
      values: [new Number()],
      resolve: (value: unknown) => ({ zIndex: String(value) }),
    }
    expect(resolveConfiguredToken(anyNumber, '10', tokens)).toEqual({
      zIndex: '10',
    })
    expect(resolveConfiguredToken(anyNumber, '.05', tokens)).toEqual({
      zIndex: '.05',
    })
    expect(() => resolveConfiguredToken(anyNumber, 'top', tokens)).toThrow(
      /"top" is not a value/,
    )
    const dynamic = { values: [], dynamic: 'number' as const, resolve: step }
    expect(resolveConfiguredToken(dynamic, 3, tokens)).toEqual({
      gap: '0.75rem',
    })
  })
})
