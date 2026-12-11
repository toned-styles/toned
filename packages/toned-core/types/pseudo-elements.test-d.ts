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
