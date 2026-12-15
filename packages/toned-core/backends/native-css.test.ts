import { describe, expect, it } from 'vitest'

import { createNativeRenderer } from '../server/index.ts'
import { defineSystem } from '../system/definers.ts'
import { nativeBackend } from './native.ts'

const resolve = (style: Record<string, unknown>) =>
  nativeBackend.resolve({ style }).style

describe('a transform written as CSS text', () => {
  it('becomes React Native operations, in order', () => {
    expect(resolve({ transform: 'rotate(180deg)' })).toEqual({
      transform: [{ rotate: '180deg' }],
    })
    expect(resolve({ transform: 'scale(.95)' })).toEqual({
      transform: [{ scale: 0.95 }],
    })
    expect(resolve({ transform: 'translateX(18px)' })).toEqual({
      transform: [{ translateX: 18 }],
    })
    expect(resolve({ transform: 'translate(4px, -6px) scale(1.08)' })).toEqual({
      transform: [{ translateX: 4 }, { translateY: -6 }, { scale: 1.08 }],
    })
    expect(
      resolve({ transform: 'scale(1, 2) rotateX(-90deg) perspective(600px)' }),
    ).toEqual({
      transform: [
        { scaleX: 1 },
        { scaleY: 2 },
        { rotateX: '-90deg' },
        { perspective: 600 },
      ],
    })
    expect(resolve({ transform: 'translateY(0) rotate(.5turn)' })).toEqual({
      transform: [{ translateY: 0 }, { rotate: '180deg' }],
    })
    expect(resolve({ transform: 'none' })).toEqual({ transform: [] })
  })

  it('refuses what native cannot draw', () => {
    expect(() => resolve({ transform: 'translateX(50%)' })).toThrow('transform')
    expect(() => resolve({ transform: 'translateX(var(--x))' })).toThrow(
      'CSS-only',
    )
    expect(() => resolve({ transform: 'wobble(2)' })).toThrow(
      'unsupported transform wobble',
    )
    expect(() => resolve({ transform: 'rotate(4px)' })).toThrow('transform')
  })
})

describe('a box shadow on native', () => {
  it('reads CSS text into layers, inset included', () => {
    expect(
      resolve({
        boxShadow:
          '0 0 0 3px #e2782c, 0 1px 0 rgba(255,255,255,.8) inset, 0 18px 40px -18px rgba(23, 20, 16, 0.32)',
      }),
    ).toEqual({
      boxShadow: [
        {
          offsetX: 0,
          offsetY: 0,
          blurRadius: 0,
          spreadDistance: 3,
          color: '#e2782c',
        },
        {
          offsetX: 0,
          offsetY: 1,
          blurRadius: 0,
          spreadDistance: 0,
          color: 'rgba(255,255,255,.8)',
          inset: true,
        },
        {
          offsetX: 0,
          offsetY: 18,
          blurRadius: 40,
          spreadDistance: -18,
          color: 'rgba(23, 20, 16, 0.32)',
        },
      ],
    })
    expect(resolve({ boxShadow: 'inset 2px 3px black' })).toEqual({
      boxShadow: [
        {
          offsetX: 2,
          offsetY: 3,
          blurRadius: 0,
          spreadDistance: 0,
          color: 'black',
          inset: true,
        },
      ],
    })
    expect(resolve({ boxShadow: 'none' })).toEqual({ boxShadow: [] })
  })

  it('takes React Native layers as they are', () => {
    const layers = [
      {
        offsetX: 0,
        offsetY: 2,
        blurRadius: 6,
        spreadDistance: 0,
        color: '#000000',
      },
      {
        offsetX: 0,
        offsetY: 1,
        blurRadius: 0,
        spreadDistance: 0,
        color: '#ffffff',
        inset: true,
      },
    ]
    expect(resolve({ boxShadow: layers })).toEqual({ boxShadow: layers })
  })

  it('refuses a shadow it cannot paint', () => {
    expect(() => resolve({ boxShadow: '0 1px 2px var(--shade)' })).toThrow(
      'CSS-only',
    )
    expect(() => resolve({ boxShadow: '0 1rem 2px black' })).toThrow(
      'boxShadow',
    )
    expect(() =>
      resolve({ boxShadow: [{ offsetX: 0, color: '#000' }] }),
    ).toThrow('boxShadow')
  })

  it('resolves a stylesheet written once for both platforms', () => {
    const system = defineSystem({ id: 'shadow-text', tokens: {} })
    const sheet = system.stylesheet({
      Root: {
        $style: { boxShadow: '0 0 0 2px #fff inset', transform: 'scale(.5)' },
      },
    })
    expect(
      createNativeRenderer(system, { tokens: {} }).resolve(sheet).Root.style,
    ).toEqual({
      boxShadow: [
        {
          offsetX: 0,
          offsetY: 0,
          blurRadius: 0,
          spreadDistance: 2,
          color: '#fff',
          inset: true,
        },
      ],
      transform: [{ scale: 0.5 }],
    })
  })
})
