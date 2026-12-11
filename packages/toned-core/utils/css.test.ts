import { describe, expect, test, vi } from 'vitest'

import { camelToKebab, transformsApart, withCssUnit } from './css.ts'

describe('camelToKebab', () => {
  test('hyphenates at each capital', () => {
    expect(camelToKebab('backgroundColor')).toBe('background-color')
    expect(camelToKebab('paddingInlineStart')).toBe('padding-inline-start')
  })

  test('lowercases a leading vendor capital', () => {
    expect(camelToKebab('WebkitTransform')).toBe('-webkit-transform')
  })

  test('leaves an already-flat name alone', () => {
    expect(camelToKebab('padding')).toBe('padding')
  })

  test('splits a name containing digits', () => {
    expect(camelToKebab('grid2Column')).toBe('grid2-column')
  })

  test('converts a repeated name once, and stays bounded for unbounded input', () => {
    expect(camelToKebab('borderTopLeftRadius')).toBe('border-top-left-radius')
    const replace = vi.spyOn(String.prototype, 'replace')
    try {
      for (let i = 0; i < 100; i++)
        expect(camelToKebab('borderTopLeftRadius')).toBe(
          'border-top-left-radius',
        )
      expect(replace).not.toHaveBeenCalled()
      // Arbitrary names (custom properties, user keys) cannot grow the memo
      // without bound: the earliest names are evicted and recomputed.
      for (let i = 0; i < 5000; i++)
        expect(camelToKebab(`custom${i}Name`)).toBe(`custom${i}-name`)
      replace.mockClear()
      expect(camelToKebab('custom0Name')).toBe('custom0-name')
      expect(replace).toHaveBeenCalledTimes(1)
    } finally {
      replace.mockRestore()
    }
  })
})

describe('withCssUnit', () => {
  // Style maps are shared between web and React Native, so a length is written
  // as a bare number. `8` on its own is not a valid CSS length, so whoever
  // turns the value into CSS text has to add the unit.

  test('adds px to a number on a length property', () => {
    expect(withCssUnit('padding', 8)).toBe('8px')
    expect(withCssUnit('marginTop', -4)).toBe('-4px')
    expect(withCssUnit('width', 100)).toBe('100px')
  })

  test('adds px to zero, so the output is always a valid length', () => {
    expect(withCssUnit('padding', 0)).toBe('0px')
  })

  test('adds px to a fractional value', () => {
    expect(withCssUnit('borderWidth', 0.5)).toBe('0.5px')
  })

  test('leaves numbers on unitless properties alone', () => {
    expect(withCssUnit('opacity', 0.5)).toBe(0.5)
    expect(withCssUnit('flexGrow', 1)).toBe(1)
    expect(withCssUnit('zIndex', 10)).toBe(10)
    expect(withCssUnit('lineHeight', 1.5)).toBe(1.5)
    expect(withCssUnit('fontWeight', 700)).toBe(700)
  })

  test('matches on the camelCase property name, as style maps are keyed', () => {
    // 'flex-grow' is not how a style map spells it, so it is not recognised —
    // callers must pass the camelCase key they hold.
    expect(withCssUnit('flexGrow', 1)).toBe(1)
    expect(withCssUnit('flex-grow', 1)).toBe('1px')
  })

  test('passes strings through, whatever they contain', () => {
    expect(withCssUnit('padding', '8px')).toBe('8px')
    expect(withCssUnit('padding', '1rem')).toBe('1rem')
    expect(withCssUnit('padding', 'auto')).toBe('auto')
    expect(withCssUnit('padding', 'calc(var(--base) * 2)')).toBe(
      'calc(var(--base) * 2)',
    )
    expect(withCssUnit('padding', 'var(--media-md__padding, 4px)')).toBe(
      'var(--media-md__padding, 4px)',
    )
  })

  test('passes non-numeric values through untouched', () => {
    expect(withCssUnit('padding', null)).toBeNull()
    expect(withCssUnit('padding', undefined)).toBeUndefined()
    expect(withCssUnit('padding', '')).toBe('')
  })

  test('does not treat a numeric string as a number', () => {
    // Only real numbers carry the implicit unit; a string is already CSS text.
    expect(withCssUnit('padding', '8')).toBe('8')
  })

  test('leaves custom properties alone', () => {
    // A custom property holds arbitrary text, not a typed length, so the
    // implicit px does not apply — matching how React treats them.
    expect(withCssUnit('--gap', 8)).toBe(8)
    expect(withCssUnit('--ratio', 0)).toBe(0)
    expect(withCssUnit('--media-md__padding', 16)).toBe(16)
  })
})

describe('transformsApart', () => {
  test('a rule that sets transform keeps its translate, rotate and scale in an env() fallback', () => {
    const apart = transformsApart([
      'opacity',
      'transform',
      'translate',
      'scale',
    ])
    expect(apart('translate', 'none')).toBe('env(toned-apart, none)')
    expect(apart('scale', '1.04')).toBe('env(toned-apart, 1.04)')
    expect(apart('transform', 'none')).toBe('none')
    expect(apart('opacity', '1')).toBe('1')
  })

  test('a prefixed transform counts, in either spelling', () => {
    expect(
      transformsApart(['WebkitTransform', 'rotate'])('rotate', '0deg'),
    ).toBe('env(toned-apart, 0deg)')
    expect(
      transformsApart(['-webkit-transform', 'rotate'])('rotate', '0deg'),
    ).toBe('env(toned-apart, 0deg)')
  })

  test('leaves a rule without transform, a keyword and a var() value alone', () => {
    expect(transformsApart(['translate', 'scale'])('translate', '10px')).toBe(
      '10px',
    )
    const apart = transformsApart(['transform', 'translate'])
    expect(apart('translate', 'initial')).toBe('initial')
    expect(apart('translate', 'var(--x, none)')).toBe('var(--x, none)')
  })
})
