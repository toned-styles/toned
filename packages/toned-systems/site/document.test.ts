import { defineAnimations } from '@toned/core'
import { expect, test } from 'vitest'

import { siteDocumentCss } from './document.ts'
import { defineSiteSystem } from './index.ts'

test('the document layer is the rules every element of the site follows', () => {
  expect(
    siteDocumentCss({
      boxSizing: 'border-box',
      reducedMotion: ['transitions', 'animations', 'smooth-scroll'],
      focusRing: {
        width: '2px',
        color: 'var(--color-ink)',
        offset: '3px',
        radius: '6px',
      },
    }),
  ).toBe(
    [
      '* { box-sizing: border-box; }',
      ':focus-visible { outline: 2px solid var(--focus-ring, var(--color-ink)); outline-offset: 3px; border-radius: 6px; }',
      '@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; scroll-behavior: auto !important; } }',
    ].join('\n'),
  )
  expect(siteDocumentCss({})).toBe('')
})

test('a site system carries its document layer', () => {
  const site = defineSiteSystem({
    id: 'doc-site',
    colors: ['ink'],
    fonts: ['sans'],
    type: {},
    radii: {},
    shadows: {},
    materials: {},
    widths: {},
    fluid: {},
    grids: {},
    ease: 'ease',
    durations: { base: 300 },
    animations: defineAnimations({}),
    document: { boxSizing: 'border-box' },
  })
  expect(site.documentCss).toBe('* { box-sizing: border-box; }')
})
