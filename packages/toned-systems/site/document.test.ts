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

test('a stop that reaches pseudo-elements names them beside every element', () => {
  expect(
    siteDocumentCss({
      reducedMotion: ['transitions', 'animations'],
      reducedMotionPseudoElements: true,
    }),
  ).toBe(
    '@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }',
  )
})

test('a field the pages differ on is each page’s, scoped to its root at the same specificity', () => {
  expect(
    siteDocumentCss({
      boxSizing: 'border-box',
      pages: {
        home: { reducedMotion: ['animations', 'smooth-scroll'] },
        order: {
          reducedMotion: ['animations'],
          reducedMotionPseudoElements: true,
          focusRing: { width: '2px', color: 'red' },
        },
      },
    }),
  ).toBe(
    [
      '* { box-sizing: border-box; }',
      '@media (prefers-reduced-motion: reduce) { :where(:root[data-page="home"]), :where(:root[data-page="home"]) * { animation: none !important; scroll-behavior: auto !important; } }',
      ':where(:root[data-page="order"]):focus-visible, :where(:root[data-page="order"]) :focus-visible { outline: 2px solid var(--focus-ring, red); }',
      '@media (prefers-reduced-motion: reduce) { :where(:root[data-page="order"]), :where(:root[data-page="order"]) *, :where(:root[data-page="order"])::before, :where(:root[data-page="order"]) *::before, :where(:root[data-page="order"])::after, :where(:root[data-page="order"]) *::after { animation: none !important; } }',
    ].join('\n'),
  )
})

test('a field both the site and a page declare is refused', () => {
  expect(() =>
    siteDocumentCss({
      boxSizing: 'border-box',
      pages: { order: { boxSizing: 'content-box' } },
    }),
  ).toThrow(/document boxSizing is declared for the site and for page order/)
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
