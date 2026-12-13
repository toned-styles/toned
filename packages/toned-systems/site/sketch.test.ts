import { describe, expect, it } from 'vitest'

import { sitePalette, sketchToTokens } from './sketch.ts'

const brand = {
  colors: ['ink', 'paper', 'accent'] as const,
  radii: { sm: '6px', lg: '16px' },
  shadows: { card: '0 1px 2px rgb(0 0 0 / 8%)' },
  fluid: { gutter: 'clamp(1rem, 2vw, 2rem)' },
  durations: { fast: 160, base: 320 },
}
const variables = {
  '--color-ink': '#1e1b19',
  '--color-paper': '#f6f1ea',
  '--color-accent': '#c4552d',
}

describe('sitePalette', () => {
  it('reads colour values from the variables and spacing from the quarter-rem steps', () => {
    const palette = sitePalette(brand, variables)
    expect(palette.colors).toEqual({
      ink: '#1e1b19',
      paper: '#f6f1ea',
      accent: '#c4552d',
    })
    expect(palette.lengths['6']).toBe('1.5rem')
    expect(palette.lengths['gutter']).toBe('clamp(1rem, 2vw, 2rem)')
    expect(palette.radii).toEqual({
      sm: '6px',
      lg: '16px',
      none: '0',
      full: '9999px',
    })
    expect(palette.durations).toEqual({ fast: '160ms', base: '320ms' })
  })
})

describe('sketchToTokens', () => {
  const palette = sitePalette(brand, variables)

  it('turns raw CSS into site tokens and reports each mapping', () => {
    const out = sketchToTokens(palette, {
      backgroundColor: 'rgba(30,27,25,.12)',
      color: '#f6f1ea',
      paddingInline: '25px',
      gap: '1rem',
      borderRadius: '16px',
      boxShadow: '0 1px 2px rgb(0 0 0 / 8%)',
    })
    expect(out.style).toEqual({
      bgColor: 'ink/12',
      textColor: 'paper',
      paddingX: 6,
      gap: 4,
      radius: 'lg',
      elevation: 'card',
    })
    expect(out.unresolved).toEqual({})
    expect(out.drift).toContainEqual(
      expect.objectContaining({
        property: 'paddingInline',
        raw: '25px',
        token: 6,
        distance: 1,
      }),
    )
  })

  it('splits a 2-, 3- or 4-value padding into the sides and pairs it can name', () => {
    expect(sketchToTokens(palette, { padding: '4px 16px' }).style).toEqual({
      paddingY: 1,
      paddingX: 4,
    })
    expect(sketchToTokens(palette, { padding: '0 0 64px' }).style).toEqual({
      paddingTop: 0,
      paddingX: 0,
      paddingBottom: 16,
    })
    expect(
      sketchToTokens(palette, { padding: '10px 14px 10px 10px' }).style,
    ).toEqual({
      paddingY: 2.5,
      paddingRight: 3,
      paddingLeft: 2.5,
    })
    expect(
      sketchToTokens(palette, { padding: '8px 8px 8px 8px' }).style,
    ).toEqual({ padding: 2 })
  })

  it('keeps a value outside tolerance, or with no token, raw and reports it', () => {
    const out = sketchToTokens(palette, {
      color: '#2d6cdf',
      paddingTop: '50%',
      mixBlendMode: 'multiply',
    })
    expect(out.style).toEqual({})
    expect(out.unresolved).toEqual({
      color: '#2d6cdf',
      paddingTop: '50%',
      mixBlendMode: 'multiply',
    })
    expect(out.drift.find((d) => d.property === 'color')).toMatchObject({
      token: 'accent',
      within: false,
    })
  })
})
