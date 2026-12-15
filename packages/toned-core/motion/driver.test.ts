/** A driver receives a system animation's keyframes as React Native styles. */
import { expect, test } from 'vitest'

import { nativeKeyframes } from './index.ts'

test('transforms fold into a transform list; a bare rotation is degrees', () => {
  expect(
    nativeKeyframes({
      keyframes: {
        from: { opacity: 0, translateY: 12, rotate: 90 },
        '50%, 75%': { scale: 1.1 },
        to: { opacity: 1 },
      },
    }),
  ).toEqual({
    from: { opacity: 0, transform: [{ translateY: 12 }, { rotate: '90deg' }] },
    '50%, 75%': { transform: [{ scale: 1.1 }] },
    to: { opacity: 1 },
  })
})
