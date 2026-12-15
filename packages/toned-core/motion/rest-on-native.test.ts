/**
 * An animation only a browser can play, such as an SVG stroke running round
 * its path, declares `native: 'rest'`: native plays nothing and the part
 * shows its own style, while the web plays the keyframes as written.
 */
import { describe, expect, test } from 'vitest'

import { buildStyles } from '../build/index.ts'
import { createNativeRenderer } from '../server/index.ts'
import { animationOf, defineAnimations, defineSystem } from '../system/index.ts'

const motion = defineAnimations({
  run: {
    keyframes: {
      from: { strokeDashoffset: 0 },
      to: { strokeDashoffset: -100 },
    },
    native: 'rest',
    duration: 1000,
    easing: 'linear',
    iterations: 'infinite',
    reducedMotion: 'none',
  },
})
const ui = defineSystem({
  id: 'rest-on-native',
  targets: ['web', 'native'],
  tokens: { ...motion.tokens },
  conditions: { animations: motion.animations },
})
const sheet = ui.stylesheet({
  Run: { $kind: 'shape', animation: 'run', $style: { strokeWidth: 2 } },
})

describe("native: 'rest'", () => {
  test('native resolves the part to its own style, with nothing to play', () => {
    const out = createNativeRenderer(ui, { tokens: {} }).resolve(sheet)
    expect(out.Run.style).toEqual({ strokeWidth: 2 })
    expect(animationOf(out.Run)).toBeUndefined()
  })

  test('the web keeps the keyframes as written', () => {
    const css = buildStyles(ui, {}).css
    expect(css).toMatch(/@keyframes [\w-]*toned_run\s*\{[^}]*stroke-dashoffset/)
  })

  test('a fallback that is neither keyframes nor rest is refused', () => {
    expect(() =>
      defineAnimations({
        run: {
          keyframes: { to: { strokeDashoffset: -100 } },
          native: 'skip' as 'rest',
          duration: 1,
          reducedMotion: 'none',
        },
      }),
    ).toThrow(/native/)
  })
})
