import { describe, expect, it } from 'vitest'

import { createWebRenderer } from '../server/index.ts'
import { defineSystem, defineToken } from '../system/definers.ts'
import type { Variants } from '../types/index.ts'
import { buildStyles } from './index.ts'

const ui = defineSystem({
  id: 'sub',
  tokens: {
    opacity: defineToken({
      values: [0, 0.5, 1],
      resolve: (opacity: number) => ({ opacity }),
    }),
    gap: defineToken({
      values: [0, 4, 8, 12],
      resolve: (gap: number) => ({ gap }),
    }),
    content: defineToken({
      values: ['""', '"+"'],
      resolve: (content: string) => ({ content }),
    }),
    position: defineToken({
      values: ['relative', 'absolute'],
      resolve: (position: string) => ({ position }),
    }),
  },
})

const card = ui
  .stylesheet({
    Root: { gap: 4, '::after': { content: '""' } },
    Label: { opacity: 1, ':hover': { opacity: 0.5 } },
  })
  .variants(
    ($: Variants<{ size: 'small' | 'large' }>) => ({
      [$.size('large')]: { Root: { gap: 12 } },
    }),
    { defaults: { size: 'small' } },
  )

describe('a subset build', () => {
  const full = buildStyles(ui)
  const subset = buildStyles(ui, { subset: { sheets: [card] } })

  it('writes only the token values and pseudo element fields its sheets use', () => {
    for (const used of [
      '.sub--gap_4{',
      '.sub--gap_12{',
      '.sub--opacity_1{',
      '.sub--opacity_0\\.5{',
      '.sub--toned-after-content::after{',
    ])
      expect(subset.css).toContain(used)
    for (const unused of [
      '.sub--gap_0{',
      '.sub--gap_8{',
      '.sub--opacity_0{',
      '.sub--position_relative{',
      '.sub--toned-after-opacity::after{',
      '.sub--toned-before-content::before{',
    ]) {
      expect(full.css).toContain(unused)
      expect(subset.css).not.toContain(unused)
    }
    expect(subset.manifest.subset).toEqual({
      atoms: ['gap_12', 'gap_4', 'opacity_0.5', 'opacity_1'],
      pseudoElements: ['after:content'],
    })
    expect(full.manifest.subset).toBeUndefined()
  })

  it('renders its sheets exactly as the full build does', () => {
    const renderer = (manifest: typeof full.manifest) =>
      createWebRenderer(ui, { manifest, tokens: {} })
    for (const variants of [{}, { size: 'large' as const }])
      expect(renderer(subset.manifest).resolve(card, { variants })).toEqual(
        renderer(full.manifest).resolve(card, { variants }),
      )
  })

  it('refuses a sheet that needs a value the subset left out', () => {
    const other = ui.stylesheet({ Root: { gap: 8 } })
    expect(() =>
      createWebRenderer(ui, { manifest: subset.manifest, tokens: {} }).resolve(
        other,
      ),
    ).toThrow(/gap_8.*left out.*buildStyles\(\{ subset \}\)/)
    const pseudo = ui.stylesheet({
      Root: { '::before': { content: '"+"' } },
    } as never)
    expect(() =>
      createWebRenderer(ui, { manifest: subset.manifest, tokens: {} }).resolve(
        pseudo,
      ),
    ).toThrow(/'::before' content.*left out/)
  })

  it('refuses an inline token object that needs a value the subset left out', () => {
    const renderer = createWebRenderer(ui, {
      manifest: subset.manifest,
      tokens: {},
    })
    expect(renderer.t({ gap: 4 } as never).className).toContain('sub--gap_4')
    // An inline object resolves when it is read.
    expect(() => renderer.t({ opacity: 0 } as never).className).toThrow(
      /opacity_0.*left out/,
    )
  })
})
