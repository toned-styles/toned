import { describe, expect, it } from 'vitest'

import {
  deltaE,
  nearest,
  parseColor,
  parseDuration,
  parseLength,
} from './index.ts'

describe('parsing raw CSS values', () => {
  it('reads hex, rgb and rgba colours', () => {
    expect(parseColor('#1e1b19')).toEqual({ r: 30, g: 27, b: 25, a: 1 })
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('#1e1b1980')?.a).toBeCloseTo(0.502, 2)
    expect(parseColor('rgba(30, 27, 25, .12)')).toEqual({
      r: 30,
      g: 27,
      b: 25,
      a: 0.12,
    })
    expect(parseColor('rgb(30 27 25 / 12%)')).toEqual({
      r: 30,
      g: 27,
      b: 25,
      a: 0.12,
    })
    expect(parseColor('white')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('var(--x)')).toBeUndefined()
  })

  it('reads lengths in px, rem and em at a 16px root', () => {
    expect(parseLength('24px')).toBe(24)
    expect(parseLength('1.5rem')).toBe(24)
    expect(parseLength('0')).toBe(0)
    expect(parseLength('50%')).toBeUndefined()
    expect(parseLength('clamp(1rem, 2vw, 2rem)')).toBeUndefined()
  })

  it('reads durations in ms and s', () => {
    expect(parseDuration('320ms')).toBe(320)
    expect(parseDuration('.3s')).toBe(300)
    expect(parseDuration('fast')).toBeUndefined()
  })
})

describe('deltaE', () => {
  it('is 0 for the same colour and about 100 between black and white', () => {
    const ink = parseColor('#1e1b19')!
    expect(deltaE(ink, ink)).toBe(0)
    expect(deltaE(parseColor('#000')!, parseColor('#fff')!)).toBeCloseTo(100, 0)
  })
})

const palette = {
  colors: { ink: '#1e1b19', paper: '#f6f1ea', accent: '#c4552d' },
  lengths: {
    '4': '1rem',
    '6': '1.5rem',
    '8': '2rem',
    gutter: 'clamp(1rem, 2vw, 2rem)',
  },
  durations: { fast: '160ms', base: '320ms', slow: '600ms' },
}

describe('nearest', () => {
  it('names an exact colour with distance 0', () => {
    expect(nearest(palette, 'color', '#1e1b19')).toMatchObject({
      token: 'ink',
      distance: 0,
      unit: 'ΔE',
      within: true,
    })
  })

  it('keeps a translucent colour as base/alpha', () => {
    expect(nearest(palette, 'color', 'rgba(30,27,25,.12)')).toMatchObject({
      token: 'ink/12',
      distance: 0,
    })
  })

  it('reports a near colour with its distance, and a far one as outside tolerance', () => {
    const near = nearest(palette, 'color', '#201c1a')!
    expect(near.token).toBe('ink')
    expect(near.distance).toBeGreaterThan(0)
    expect(near.within).toBe(true)
    const far = nearest(palette, 'color', '#2d6cdf')!
    expect(far.within).toBe(false)
  })

  it('maps lengths to steps by px error, ignoring values it cannot measure', () => {
    expect(nearest(palette, 'length', '25px')).toMatchObject({
      token: '6',
      distance: 1,
      unit: 'px',
      within: true,
    })
    expect(nearest(palette, 'length', '40px')).toMatchObject({
      token: '8',
      within: false,
    })
    expect(nearest(palette, 'length', 'auto')).toBeUndefined()
  })

  it('maps durations by ms error', () => {
    expect(nearest(palette, 'duration', '.3s')).toMatchObject({
      token: 'base',
      distance: 20,
      unit: 'ms',
      within: true,
    })
  })

  it('takes tolerances', () => {
    expect(
      nearest(palette, 'length', '25px', { tolerance: { length: 0 } })?.within,
    ).toBe(false)
  })
})
