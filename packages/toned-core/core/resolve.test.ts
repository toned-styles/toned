import { describe, expect, test, vi } from 'vitest'

import { __resetWarnings } from '../utils/warnOnce.ts'
import { resolveConfiguredToken } from './resolve.ts'

const tokens = {} as never
const step = (value: number | string) => ({
  gap: typeof value === 'number' ? `${value / 4}rem` : value,
})

describe('a token resolves only the values it takes', () => {
  // A wrong value is the author's mistake, found in development. In a render it must not
  // take the page down: before the check, the resolver made what it could of the value.
  const refused = (run: () => unknown) => {
    __resetWarnings()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      return {
        result: run(),
        warnings: warn.mock.calls.map((call) => String(call[0])),
      }
    } finally {
      warn.mockRestore()
    }
  }

  test('a closed token warns of a value it does not list, naming the number a numeral meant', () => {
    const gap = { values: [4, 7, 'auto'] as const, resolve: step }
    expect(refused(() => resolveConfiguredToken(gap, 7, tokens))).toEqual({
      result: { gap: '1.75rem' },
      warnings: [],
    })
    const numeral = refused(() => resolveConfiguredToken(gap, '7', tokens))
    expect(numeral.result).toEqual({ gap: '7' })
    expect(numeral.warnings).toEqual([
      expect.stringMatching(
        /"7" is not a value of this token.*Write the number 7, not the string/,
      ),
    ])
    const wide = refused(() => resolveConfiguredToken(gap, 'wide', tokens))
    expect(wide.result).toEqual({ gap: 'wide' })
    expect(wide.warnings).toEqual([
      expect.stringMatching(/"wide" is not a value of this token/),
    ])
    expect(refused(() => resolveConfiguredToken(gap, 130, tokens))).toEqual({
      result: { gap: '32.5rem' },
      warnings: [expect.stringMatching(/130 is not a value of this token/)],
    })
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
    expect(
      refused(() => resolveConfiguredToken(anyNumber, 'top', tokens)).warnings,
    ).toEqual([expect.stringMatching(/"top" is not a value/)])
    const dynamic = { values: [], dynamic: 'number' as const, resolve: step }
    expect(resolveConfiguredToken(dynamic, 3, tokens)).toEqual({
      gap: '0.75rem',
    })
  })
})
