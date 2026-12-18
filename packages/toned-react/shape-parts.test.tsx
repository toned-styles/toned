import { cleanup, render } from '@testing-library/react'
// @vitest-environment happy-dom
import type { Variants } from '@toned/core'
import { defineAnimations, defineSystem } from '@toned/core'
import type { NativeHostAdapter } from '@toned/core/stylesheet'
import * as React from 'react'
import { afterEach, expect, test } from 'vitest'

import { ConfigProvider, createElements } from './index.ts'
import native from './react-native.ts'
import web from './react-web.ts'

afterEach(cleanup)

const system = defineSystem({ id: 'shape-parts', tokens: {} })

const sheet = system
  .stylesheet({
    Ring: {
      $kind: 'shape',
      $style: {
        fill: 'none',
        stroke: '#888',
        strokeWidth: 12,
        strokeLinecap: 'round',
        strokeDasharray: '5 4',
        strokeOpacity: 0.1,
      },
      '@platform web': {
        $style: { transition: 'stroke-dashoffset 1.2s ease-out' },
      },
    },
  })
  .variants(($: Variants<{ on: boolean }>) => ({
    [$.on(true)]: { Ring: { $style: { stroke: '#e33', strokeOpacity: 0.55 } } },
  }))
const S = createElements(sheet)

/** react-native-svg's shapes are classes, and their Animated versions are
 * forwardRef objects: a shape part is styled through props whatever wraps it. */
const seen: Array<Record<string, unknown>> = []
const Shape = React.forwardRef(function Shape(
  props: Record<string, unknown>,
  _ref: React.Ref<unknown>,
) {
  seen.push({ ...props })
  return null
})

const adapter: NativeHostAdapter = {
  id: 'shape-parts-fixture',
  renderer: 'custom',
  version: '1',
  accepts: () => false,
  patch: () => {},
  resetStyle: () => null,
  resetProp: () => null,
}
const nativeConfig = {
  ...native,
  nativeHost: adapter,
  resolveElement: () => 'div',
  useClassName: false,
  getTokens: () => ({}),
}

function lastStyle() {
  const style = seen.at(-1)?.['style']
  return Array.isArray(style) ? Object.assign({}, ...style) : style
}

test('a shape part carries its paint through props on native, follows its variants and takes $dynamic values', () => {
  seen.length = 0
  const wrap = (on: boolean, offset: number) => (
    <ConfigProvider config={nativeConfig}>
      <S on={on}>
        <S.Ring as={Shape} r={40} $dynamic={{ strokeDashoffset: offset }} />
      </S>
    </ConfigProvider>
  )
  const view = render(wrap(false, 10))
  expect(lastStyle()).toMatchObject({
    fill: 'none',
    stroke: '#888',
    strokeWidth: 12,
    strokeDasharray: '5 4',
    strokeDashoffset: 10,
  })
  expect(lastStyle()).not.toHaveProperty('transition')
  expect(seen.at(-1)?.['r']).toBe(40)
  view.rerender(wrap(true, 20))
  expect(lastStyle()).toMatchObject({
    stroke: '#e33',
    strokeOpacity: 0.55,
    strokeDashoffset: 20,
  })
})

test('a shape part on the web keeps its web transition and unitless paint', () => {
  seen.length = 0
  render(
    <ConfigProvider
      config={{ ...web, useClassName: false, getTokens: () => ({}) }}
    >
      <S on={false}>
        <S.Ring as={Shape} />
      </S>
    </ConfigProvider>,
  )
  expect(seen.at(-1)?.['ref']).toBeUndefined()
  expect(lastStyle()).toMatchObject({
    stroke: '#888',
    strokeWidth: 12,
    transition: 'stroke-dashoffset 1.2s ease-out',
  })
})

test('a shape part names the SVG element it needs when rendered without one', () => {
  expect(() =>
    render(
      <ConfigProvider config={nativeConfig}>
        <S on={false}>
          <S.Ring />
        </S>
      </ConfigProvider>,
    ),
  ).toThrow(/Ring.*shape.*as=/)
})

const motion = defineAnimations({
  wipe: {
    keyframes: {
      from: { clipPath: 'inset(0 100% 0 0)' },
      to: { clipPath: 'inset(0 0 0 0)' },
    },
    native: { keyframes: { from: { opacity: 0 }, to: { opacity: 1 } } },
    duration: 1100,
    easing: 'linear',
    fillMode: 'backwards',
    reducedMotion: 'none',
  },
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
const animated = defineSystem({
  id: 'shape-animations',
  targets: ['web', 'native'],
  tokens: { ...motion.tokens },
  conditions: { animations: motion.animations },
})
const A = createElements(
  animated.stylesheet({
    Line: { $kind: 'shape', animation: 'wipe', $style: { strokeWidth: 2 } },
    Run: { $kind: 'shape', animation: 'run', $style: { strokeWidth: 2 } },
  }),
)

test('a shape part plays its animation on the web, retimed by $dynamic', () => {
  seen.length = 0
  render(
    <ConfigProvider
      config={{ ...web, useClassName: false, getTokens: () => ({}) }}
    >
      <A.Line as={Shape} $dynamic={{ animationDelay: 200 }} />
      <A.Run as={Shape} />
    </ConfigProvider>,
  )
  const [line, run] = seen.map((props) => {
    const style = props['style']
    return Array.isArray(style) ? Object.assign({}, ...style) : style
  })
  expect(line['animationName']).toMatch(/toned_wipe/)
  expect(line['animationDelay']).toBe('200ms')
  expect(run['animationName']).toMatch(/toned_run/)
})

test('a shape part rests on native: its own paint, no animation fields', () => {
  seen.length = 0
  render(
    <ConfigProvider config={nativeConfig}>
      <A.Line as={Shape} $dynamic={{ animationDelay: 200 }} />
      <A.Run as={Shape} />
    </ConfigProvider>,
  )
  for (const props of seen) {
    const style = props['style']
    const flat = Array.isArray(style) ? Object.assign({}, ...style) : style
    expect(flat).toEqual({ strokeWidth: 2 })
  }
  expect(seen).toHaveLength(2)
})

// A motion driver plays a part's animation through the animated element it
// renders the part with. A shape is never rendered through it, so the driver's
// style, whose first frame hides the part, would hold the shape hidden for good.
test('a shape part rests on native under a motion driver too', () => {
  seen.length = 0
  const handed: unknown[] = []
  const driver = {
    element: (target: unknown) => target,
    style: (animation: unknown) => {
      handed.push(animation)
      return { opacity: 0, animationName: { from: { opacity: 0 } } }
    },
  }
  render(
    <ConfigProvider config={{ ...nativeConfig, motion: { driver } }}>
      <A.Line as={Shape} $dynamic={{ animationDelay: 200 }} />
      <A.Run as={Shape} />
    </ConfigProvider>,
  )
  for (const props of seen) {
    const style = props['style']
    const flat = Array.isArray(style) ? Object.assign({}, ...style) : style
    expect(flat).toEqual({ strokeWidth: 2 })
  }
  expect(seen).toHaveLength(2)
  expect(handed).toEqual([])
})
