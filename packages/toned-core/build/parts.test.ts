import { describe, expect, it } from 'vitest'

import { createWebRenderer } from '../server/index.ts'
import { defineSystem, defineToken } from '../system/definers.ts'
import type { Variants } from '../types/index.ts'
import { camelToKebab } from '../utils/css.ts'
import { buildStyles } from './index.ts'

const ui = defineSystem({
  id: 'pt',
  tokens: {
    opacity: defineToken({
      values: [0, 0.5, 1],
      resolve: (opacity: number) => ({ opacity }),
    }),
    gap: defineToken({
      values: [0, 4, 12],
      resolve: (gap: number) => ({ gap }),
    }),
  },
})

const card = ui
  .stylesheet({
    Root: { gap: 4 },
    Label: { opacity: 1, ':hover': { opacity: 0.5 } },
    Badge: { opacity: 0, ':focus': { opacity: 1 } },
  })
  .variants(
    ($: Variants<{ tone: 'quiet' | 'loud' }>) => ({
      [$.tone('loud')]: { Badge: { ':hover': { opacity: 0.5 } } },
    }),
    { defaults: { tone: 'quiet' } },
  )

const declarations = (style: Readonly<Record<string, unknown>>) =>
  Object.entries(style)
    .map(([name, value]) =>
      name.startsWith('--')
        ? `${name}:${String(value)}`
        : `${camelToKebab(name)}:${String(value)}`,
    )
    .join(';')

describe('a subset build compiles each part style its sheets render', () => {
  const full = buildStyles(ui)
  const subset = buildStyles(ui, { subset: { sheets: [card] } })
  const inline = createWebRenderer(ui, { manifest: full.manifest })
  const compiled = createWebRenderer(ui, { manifest: subset.manifest })

  it('writes the style a part would carry inline as one class rule, after the atomic classes', () => {
    const label = inline.resolve(card).Label
    expect(Object.keys(label.style).length).toBeGreaterThan(0)
    const parts = subset.manifest.subset?.parts ?? []
    expect(parts.length).toBeGreaterThan(0)
    const rule = subset.css.indexOf(`{${declarations(label.style)}}`)
    expect(rule).toBeGreaterThan(subset.css.indexOf('.pt--opacity_1{'))
    expect(full.css).not.toContain('.pt--p_')
  })

  it('renders that part with the class instead of an inline style', () => {
    for (const variants of [{}, { tone: 'loud' as const }]) {
      const before = inline.resolve(card, { variants })
      const after = compiled.resolve(card, { variants })
      for (const part of ['Label', 'Badge'] as const) {
        expect(after[part].style).toEqual({})
        const [added] = (after[part].className ?? '')
          .split(' ')
          .filter((name) => !before[part].className?.split(' ').includes(name))
        expect(added).toMatch(/^pt--p_[0-9a-z]+$/)
        expect(subset.css).toContain(
          `.${added}.${added}{${declarations(before[part].style)}}`,
        )
      }
      expect(after.Root).toEqual(before.Root)
    }
  })

  it('keeps inline a style the build never rendered', () => {
    const other = ui.stylesheet({
      Label: { opacity: 1, ':focus': { opacity: 0.5 } },
    })
    const label = compiled.resolve(other).Label
    expect(label.className ?? '').not.toContain('pt--p_')
    expect(label).toEqual(inline.resolve(other).Label)
  })
})
