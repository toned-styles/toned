/**
 * Compile-time contracts for animation timing and play state on a part:
 * `$dynamic` takes a per-instance delay or duration as milliseconds, and a
 * portable `$style` may pause a part's animation, which both platforms honour.
 */
import type { Variants } from '@toned/core'
import { defineAnimations, defineSystem } from '@toned/core'

import { createElements } from './index.ts'

const motion = defineAnimations({
  rise: {
    keyframes: { from: { opacity: 0 } },
    duration: 200,
    reducedMotion: 'none',
  },
})
const system = defineSystem({
  id: 'animation-timing',
  targets: ['web', 'native'],
  tokens: { ...motion.tokens },
  conditions: { animations: motion.animations },
})

const S = createElements(
  system
    .stylesheet({ Card: { animation: 'rise' } })
    .variants(($: Variants<{ paused: boolean }>) => ({
      [$.paused(true)]: { Card: { $style: { animationPlayState: 'paused' } } },
    })),
)

export const timed = (
  <S paused={false}>
    <S.Card $dynamic={{ animationDelay: 120, animationDuration: 400 }} />
    <S.Card $dynamic={{ animationDelay: 120, opacity: 0.5 }} />
    {/* @ts-expect-error — timing is milliseconds or CSS time, never a flag */}
    <S.Card $dynamic={{ animationDelay: true }} />
  </S>
)
