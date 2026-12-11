import { describe, expect, it } from 'vitest'

import { sketchCss } from './sketch.ts'

const lines = (css: string) => css.split('\n')

describe('sketchCss', () => {
  it('writes a supports condition as a feature query, nesting the media inside it', () => {
    const s = sketchCss(
      'hero',
      {
        Root: {
          '@scrolled': { '@motion': { display: 'block' } },
          '@!scrolled': { display: 'none' },
        },
      },
      {
        media: {
          scrolled: 'supports (animation-timeline: scroll())',
          motion: '(prefers-reduced-motion: no-preference)',
        },
      },
    )
    expect(lines(s.$css)).toEqual([
      '@supports (animation-timeline: scroll()) { @media (prefers-reduced-motion: no-preference) { .sk-hero-Root { display: block; } } }',
      '@supports not (animation-timeline: scroll()) { .sk-hero-Root { display: none; } }',
    ])
  })

  it('gives each part a class and its declarations', () => {
    const s = sketchCss('hero', { Root: { paddingTop: '8px', '--p': 0 } })
    expect(s.Root.className).toBe('sk-hero-Root')
    expect(lines(s.$css)).toEqual([
      '.sk-hero-Root { padding-top: 8px; --p: 0; }',
    ])
  })

  it('reads a state alias from the sketch, then the site, else as written', () => {
    const s = sketchCss(
      'menu',
      {
        Item: {
          ':in': { opacity: 1 },
          ':pressed': { color: 'red' },
          ':open': { display: 'block' },
          ':nth-child(3)': { order: 3 },
          '::after': { content: '""' },
        },
      },
      { states: { in: '[data-in]' } },
    )
    expect(lines(s.$css)).toEqual([
      '.sk-menu-Item[data-in] { opacity: 1; }',
      '.sk-menu-Item[aria-pressed="true"] { color: red; }',
      '.sk-menu-Item:is([open], [data-open]) { display: block; }',
      '.sk-menu-Item:nth-child(3) { order: 3; }',
      '.sk-menu-Item::after { content: ""; }',
    ])
  })

  it('a part that provides a context carries its marker; @within reads it, or the context root', () => {
    const s = sketchCss(
      'hero',
      {
        Root: { $context: 'hero', padding: 0 },
        Title: {
          '@within hero:in': { opacity: 1 },
          '@within hero:hover': { color: 'red' },
          '@within js': { opacity: 0, ':in': { opacity: 1 } },
        },
      },
      {
        states: { in: '[data-in]' },
        contexts: {
          hero: { states: ['in', 'hover'] },
          js: { root: '[data-js]' },
        },
      },
    )
    expect(s.Root.className).toBe('sk-hero-Root sk-ctx-hero')
    expect(lines(s.$css)).toEqual([
      '.sk-hero-Root { padding: 0; }',
      '.sk-ctx-hero[data-in] .sk-hero-Title { opacity: 1; }',
      '.sk-ctx-hero:hover .sk-hero-Title { color: red; }',
      ':is([data-js]) .sk-hero-Title { opacity: 0; }',
      ':is([data-js]) .sk-hero-Title[data-in] { opacity: 1; }',
    ])
  })

  it('media keys read the sketch, then the site; a raw query and a negation pass through', () => {
    const s = sketchCss(
      'band',
      {
        Root: {
          '@max-640': { padding: '0 8px' },
          '@md': { padding: '0 16px' },
          '@!can-hover': { cursor: 'auto' },
          '@media (max-width: 980px)': { gap: '4px' },
        },
      },
      { media: { 'max-640': '(max-width: 640px)' } },
    )
    expect(lines(s.$css)).toEqual([
      '@media (max-width: 640px) { .sk-band-Root { padding: 0 8px; } }',
      '@media (min-width: 48rem) { .sk-band-Root { padding: 0 16px; } }',
      '@media not all and (hover: hover) { .sk-band-Root { cursor: auto; } }',
      '@media (max-width: 980px) { .sk-band-Root { gap: 4px; } }',
    ])
  })
})
