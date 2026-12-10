import { expect, test } from 'vitest'

import {
  camel,
  colorVariables,
  isColorValue,
  measureClamp,
  measureColor,
  measureShadow,
  measureTransition,
  resolveVars,
} from './values.ts'

test('colours in any syntax measure as RGBA; non-colours do not', () => {
  expect(measureColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
  expect(measureColor('rgba(30,27,25,.12)')).toEqual({
    r: 30,
    g: 27,
    b: 25,
    a: 0.12,
  })
  expect(measureColor('hsl(20 10% 50% / .4)')).toEqual({
    r: 140,
    g: 123,
    b: 115,
    a: 0.4,
  })
  expect(measureColor('transparent')?.a).toBe(0)
  expect(measureColor('currentColor')).toBeUndefined()
  expect(measureColor('linear-gradient(red, blue)')).toBeUndefined()
  expect(measureColor('1px')).toBeUndefined()
})

test('clamps, shadows and transitions', () => {
  expect(measureClamp('clamp(1rem, 0.5rem  +  2vw, 40px)')).toEqual({
    min: 16,
    preferred: '0.5rem + 2vw',
    max: 40,
  })
  expect(measureClamp('min(1rem, 2vw)')).toBeUndefined()
  const [layer] = measureShadow('0 10px 30px -10px rgba(0,0,0,.3)')!
  expect(layer!.lengths).toEqual([0, 10, 30, -10])
  expect(layer!.color?.a).toBe(0.3)
  expect(measureShadow('0 0 0 1px var(--x)')).toBeUndefined()
  expect(
    measureTransition('opacity .4s var(--ease), transform 400ms ease 50ms'),
  ).toEqual([
    {
      property: 'opacity',
      duration: 400,
      delay: undefined,
      easing: 'var(--ease)',
    },
    { property: 'transform', duration: 400, delay: 50, easing: 'ease' },
  ])
})

test('root variables are substituted; runtime ones are kept', () => {
  const root = new Map([
    ['--ink', '#1e1b19'],
    ['--line', 'rgba(30,27,25,.12)'],
    ['--a', 'var(--ink)'],
  ])
  expect(resolveVars('1px solid var(--line)', root, new Set())).toEqual({
    value: '1px solid rgba(30,27,25,.12)',
    runtime: [],
  })
  expect(resolveVars('var(--a)', root, new Set()).value).toBe('#1e1b19')
  expect(resolveVars('calc(var(--p) * 1px)', root, new Set(['--p']))).toEqual({
    value: 'calc(var(--p) * 1px)',
    runtime: ['--p'],
  })
  expect(resolveVars('var(--nope, 2px)', root, new Set()).value).toBe('2px')
  // A runtime variable keeps its var(); a root one in its fallback is still substituted.
  expect(
    resolveVars('var(--deep, var(--ink))', root, new Set(['--deep'])),
  ).toEqual({
    value: 'var(--deep, #1e1b19)',
    runtime: ['--deep'],
  })
})

test('a runtime variable is kept however deeply its fallback nests', () => {
  const root = new Map([['--nav', '72px']])
  expect(
    resolveVars(
      'var(--side-top, calc(var(--nav) + clamp(18px, 3.4vh, 40px)))',
      root,
      new Set(['--side-top']),
    ),
  ).toEqual({
    value: 'var(--side-top, calc(72px + clamp(18px, 3.4vh, 40px)))',
    runtime: ['--side-top'],
  })
  expect(
    resolveVars(
      'var(--gone, min(calc(var(--nav) * 2), max(1px, 2px)))',
      root,
      new Set(),
    ).value,
  ).toBe('min(calc(72px * 2), max(1px, 2px))')
})

test('property names to camelCase', () => {
  expect(camel('background-color')).toBe('backgroundColor')
  expect(camel('-webkit-backdrop-filter')).toBe('WebkitBackdropFilter')
  expect(camel('--x-y')).toBe('--x-y')
})

test('a variable the page only ever assigns colours is a colour, and so is a value built from them', () => {
  const assigned = new Map([
    ['--bg', ['#F6ECE7', 'var(--blush)', 'rgba(0,0,0,.5)']],
    ['--tint', ['var(--bg)']],
    ['--tex', ['url(grain.png)']],
    ['--mixed', ['#fff', 'var(--tex)']],
  ])
  const colors = colorVariables(assigned, new Map([['--blush', '#E8C9BC']]))
  expect([...colors].sort()).toEqual(['--bg', '--tint'])
  expect(isColorValue('var(--bg, #fff)', colors)).toBe(true)
  expect(isColorValue('var(--tint, var(--bg))', colors)).toBe(true)
  expect(isColorValue('color-mix(in oklab, #fff, var(--bg) 40%)', colors)).toBe(
    true,
  )
  expect(isColorValue('transparent', colors)).toBe(true)
  expect(isColorValue('var(--tex)', colors)).toBe(false)
  expect(isColorValue('var(--mixed, #fff)', colors)).toBe(false)
  expect(isColorValue('var(--bg, url(a.png))', colors)).toBe(false)
  expect(isColorValue('var(--bg) url(a.png)', colors)).toBe(false)
})
