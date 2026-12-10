import { expect, test } from 'vitest'

import { brandAnimations, parseAnimation } from './animations.ts'
import { parseStylesheet } from './css.ts'
import type { Use } from './vocabulary.ts'

const read = (css: string) => {
  const { rules, declarations } = parseStylesheet(css, {
    origin: 'style:0',
    line: 1,
  })
  const uses: Use[] = declarations
    .filter((d) => d.kind === 'style' && !d.important)
    .map((d) => ({
      id: d.id,
      property: d.property.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()),
      value: d.value,
      rule: d.ruleId,
    }))
  const id = (selector: string) =>
    declarations.find((d) => d.selector === selector)!.id
  return {
    result: brandAnimations({ rules, uses, valueOf: (d) => d.value }),
    id,
  }
}

test('parseAnimation reads the shorthand in any order', () => {
  expect(
    parseAnimation('rise .6s cubic-bezier(.2,.7,.1,1) 200ms both'),
  ).toEqual({
    name: 'rise',
    duration: 600,
    easing: 'cubic-bezier(.2,.7,.1,1)',
    delay: 200,
    fillMode: 'both',
  })
  expect(parseAnimation('infinite linear spin 2s alternate')).toEqual({
    name: 'spin',
    duration: 2000,
    easing: 'linear',
    iterations: 'infinite',
    direction: 'alternate',
  })
  expect(parseAnimation('wkd 7s steps(1, end) 3')).toMatchObject({
    easing: 'steps(1, end)',
    iterations: 3,
  })
  expect(parseAnimation('a 1s, b 2s')).toBeUndefined()
})

test('keyframes and the animations that run them become brand animations; each use is a token', () => {
  const { result, id } = read(`
    @keyframes rise { from { opacity: 0; translate: 0 8px } to { opacity: 1; translate: none } }
    @keyframes spin { to { rotate: 1turn } }
    .a { animation: rise .6s ease-out both }
    .b { animation: rise .9s ease-out .2s both }
    .c { animation: rise .6s linear }
    .d { animation: spin 2s linear infinite }
    .e { animation: gone 1s }
    .f { animation: none }
    @media (prefers-reduced-motion: reduce) { .d { animation: none } }
  `)
  expect(result.animations).toEqual({
    rise: {
      keyframes: {
        from: { opacity: '0', translate: '0 8px' },
        to: { opacity: '1', translate: 'none' },
      },
      duration: 600,
      easing: 'ease-out',
      fillMode: 'both',
      reducedMotion: 'keep',
    },
    'rise-2': {
      keyframes: {
        from: { opacity: '0', translate: '0 8px' },
        to: { opacity: '1', translate: 'none' },
      },
      duration: 600,
      easing: 'linear',
      reducedMotion: 'keep',
    },
    spin: {
      keyframes: { to: { rotate: '1turn' } },
      duration: 2000,
      easing: 'linear',
      iterations: 'infinite',
      reducedMotion: 'none',
    },
  })
  expect(result.outcomes.get(id('.a'))).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'rise',
  })
  expect(result.outcomes.get(id('.b'))).toEqual({
    kind: 'token',
    prop: 'animation + duration + delay',
    token: 'rise 900 200',
  })
  expect(result.outcomes.get(id('.c'))).toMatchObject({ token: 'rise-2' })
  expect(result.outcomes.get(id('.e'))).toEqual({
    kind: 'raw',
    reason: 'no @keyframes gone on the page',
  })
  expect(result.outcomes.get(id('.f'))).toEqual({
    kind: 'token',
    prop: 'animation',
    token: 'none',
  })
})

test('a page that stops every animation under reduced motion gives each one reducedMotion none', () => {
  const { result } = read(`
    @keyframes rise { to { opacity: 1 } }
    .a { animation: rise 1s }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important } }
  `)
  expect(result.animations.rise?.reducedMotion).toBe('none')
})
