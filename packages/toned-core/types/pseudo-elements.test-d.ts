/**
 * Compile-time contracts for `'::before'` / `'::after'` blocks: a part takes
 * them at its top level and under its conditions, with the same token fields
 * the part takes. `tsc` is the test.
 */
import { defineSystem, defineToken } from '../system/index.ts'

const opacity = defineToken({
  values: [0, 1] as const,
  resolve: (value) => ({ opacity: value }),
})

const ui = defineSystem({
  id: 'pseudo',
  tokens: { opacity },
  conditions: { media: { md: 768 } },
})

ui.stylesheet({
  Root: {
    opacity: 1,
    '::before': { opacity: 0 },
    '::after': { opacity: 0, '@md': { opacity: 1 } },
    ':hover': { '::after': { opacity: 1 } },
    '@md': { '::before': { opacity: 1 } },
  },
})

ui.stylesheet({
  Root: {
    // @ts-expect-error -- a pseudo element takes the system's token values only
    '::before': { opacity: 2 },
  },
})

const carousel = defineSystem({
  id: 'carousel',
  tokens: { opacity },
  pseudoElements: ['scroll-button', 'scroll-marker'],
})

carousel.stylesheet({
  Root: {
    '::scroll-button(*)': { opacity: 0, ':disabled': { opacity: 1 } },
    '::scroll-button(left)': { opacity: 1 },
    ':hover': { '::scroll-button(*)': { opacity: 1 } },
  },
  Item: {
    '::scroll-marker': { opacity: 0, ':target-current': { opacity: 1 } },
  },
})

carousel.stylesheet({
  Root: {
    // @ts-expect-error -- the system does not declare scroll-marker-group
    '::scroll-marker-group': { opacity: 1 },
  },
})

carousel.stylesheet({
  Root: {
    // @ts-expect-error -- a scroll marker has no :disabled
    '::scroll-marker': { ':disabled': { opacity: 1 } },
  },
})

ui.stylesheet({
  Root: {
    // @ts-expect-error -- a system that declares no family takes no scroll button
    '::scroll-button(*)': { opacity: 1 },
  },
})
