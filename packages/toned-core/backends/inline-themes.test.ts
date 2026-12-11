import { describe, expect, it } from 'vitest'

import { createInlineRenderer } from '../server/index.ts'
import { defineSystem, defineToken } from '../system/definers.ts'
import { definePalette } from '../system/palette.ts'

describe('inline renderer with a palette', () => {
  const colors = ['canvas', 'ink', 'brand'] as const
  const ui = defineSystem({
    inset: defineToken({
      values: [0, 12],
      resolve: (value) => ({ padding: value }),
    }),
    bgColor: defineToken({
      values: colors,
      resolve: (value, tokens) => ({ backgroundColor: tokens[value] }),
    }),
    textColor: defineToken({
      values: colors,
      resolve: (value, tokens) => ({ color: tokens[value] }),
    }),
    outline: defineToken({
      values: ['card'],
      resolve: (_value, tokens) => ({
        border: `1px solid ${tokens['ink']}`,
        borderRadius: 8,
      }),
    }),
  })
  const palette = definePalette(
    {
      canvas: { light: '#ffffff', dark: '#0a0e14' },
      ink: { light: '#111111', dark: '#f4f6f8' },
      brand: '#cc6944',
    },
    {
      themes: {
        light: { default: true, colorScheme: 'light' },
        dark: { colorScheme: 'dark' },
      },
    },
  )
  const renderer = createInlineRenderer(ui, {
    tokens: {},
    palette,
    themeSelectors: { dark: ['[data-ogsc]'] },
  })

  it('renders the default theme inline and marks only theme-dependent values', () => {
    const sheet = ui.stylesheet({
      Card: {
        bgColor: 'canvas',
        textColor: 'brand',
        inset: 12,
        outline: 'card',
      },
    })
    expect(renderer.resolve(sheet).Card).toEqual({
      style: {
        backgroundColor: '#ffffff',
        color: '#cc6944',
        padding: 12,
        border: '1px solid #111111',
        borderRadius: 8,
      },
      className: 'tnd-bgColor-canvas tnd-outline-card',
    })
  })

  it('leaves a part with no theme-dependent value classless', () => {
    const sheet = ui.stylesheet({ Card: { textColor: 'brand', inset: 0 } })
    expect(renderer.resolve(sheet).Card).not.toHaveProperty('className')
  })

  it('drops the class when a later declaration overrides the field', () => {
    const sheet = ui.stylesheet({
      Card: { bgColor: 'canvas', $style: { backgroundColor: '#123456' } },
    })
    expect(renderer.resolve(sheet).Card).toEqual({
      style: { backgroundColor: '#123456' },
    })
  })

  it('generates every theme rule from the system and palette alone', () => {
    const css = renderer.themeCss
    expect(css).toContain(':root{color-scheme:light dark}')
    expect(css).toContain(
      '@media (prefers-color-scheme: dark){.tnd-bgColor-canvas{background-color:#0a0e14 !important}',
    )
    expect(css).toContain('.tnd-textColor-ink{color:#f4f6f8 !important}')
    expect(css).toContain(
      '.tnd-outline-card{border:1px solid #f4f6f8 !important}',
    )
    expect(css).toContain(
      '[data-ogsc] .tnd-bgColor-canvas{background-color:#0a0e14 !important}',
    )
    // Theme-invariant values get no rule, and unchanged fields stay out of a rule.
    expect(css).not.toContain('brand')
    expect(css).not.toContain('inset')
    expect(css).not.toContain('border-radius')
  })

  it('keeps the plain inline renderer classless with no theme CSS', () => {
    const plain = createInlineRenderer(ui, {
      tokens: { canvas: '#fff', ink: '#111', brand: '#c64' },
    })
    expect(
      plain.resolve(ui.stylesheet({ Card: { bgColor: 'canvas' } })).Card,
    ).toEqual({ style: { backgroundColor: '#fff' } })
    expect(plain.themeCss).toBe('')
  })

  it('refuses a palette theme selector for an undeclared theme', () => {
    expect(() =>
      createInlineRenderer(ui, {
        tokens: {},
        palette,
        themeSelectors: { dusk: ['.dusk'] },
      }),
    ).toThrow(/dusk/)
  })
})
