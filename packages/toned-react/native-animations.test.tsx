// @vitest-environment happy-dom
/**
 * A part whose stylesheet names a system animation plays it on native: the
 * binding hands the part's keyframes to the motion player when the host
 * commits, on the config's clock and reduced-motion preference, keeps it
 * playing across re-renders that leave the animation alone, and disposes it
 * when the animation changes or the part unmounts. A part's `$dynamic`
 * animation timing retimes that one instance, on both platforms.
 */
import { cleanup, render } from '@testing-library/react'
import type { Variants } from '@toned/core'
import { defineAnimations, defineSystem } from '@toned/core'
import { nativeBackend } from '@toned/core/backends'
import {
  createTestClock,
  type NativeAnimation,
  type NativeMotionDriver,
  type ReducedMotionSource,
} from '@toned/core/motion'
import { createRenderer } from '@toned/core/server'
import type { NativeHostAdapter } from '@toned/core/stylesheet'
import { useCallback, useState } from 'react'
import { afterEach, expect, test } from 'vitest'

import { ConfigProvider, createElements, TonedProvider } from './index.ts'
import native from './react-native.ts'
import web from './react-web.ts'

afterEach(cleanup)

const motion = defineAnimations({
  rise: {
    keyframes: { from: { opacity: 0, translateY: 10 } },
    duration: 100,
    easing: 'linear',
    fillMode: 'backwards',
    reducedMotion: 'none',
  },
  breathe: {
    keyframes: { '0%, 100%': { opacity: 1 }, '50%': { opacity: 0.5 } },
    duration: 100,
    easing: 'linear',
    iterations: 'infinite',
    reducedMotion: 'none',
  },
})
const system = defineSystem({
  id: 'native-animations',
  targets: ['web', 'native'],
  tokens: { ...motion.tokens },
  conditions: { animations: motion.animations },
})

const sheet = system
  .stylesheet({ Card: { animation: 'rise' }, Dot: { animation: 'breathe' } })
  .variants(($: Variants<{ still: boolean; paused: boolean }>) => ({
    [$.still(true)]: { Card: { animation: 'none' } },
    [$.paused(true)]: {
      Dot: { $style: { animationPlayState: 'paused' } },
    },
  }))
const S = createElements(sheet)

/** Each DOM node stands in for a native host; its patches (diffs) accumulate in `painted`. */
const painted = new Map<object, Record<string, unknown>>()
const adapter: NativeHostAdapter = {
  id: 'native-animations-fixture',
  renderer: 'custom',
  version: '1',
  accepts: () => true,
  patch: (host: object, props: Record<string, unknown>) => {
    painted.set(host, {
      ...painted.get(host),
      ...(props['style'] as object),
    })
  },
  resetStyle: () => null,
  resetProp: () => null,
}

const preference = (initial: boolean) => {
  let reduced = initial
  const listeners = new Set<(value: boolean) => void>()
  const source: ReducedMotionSource = {
    current: () => reduced,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    source,
    set(value: boolean) {
      reduced = value
      for (const listener of listeners) listener(value)
    },
  }
}

function nativeConfig(
  clock = createTestClock(),
  reducedMotion: boolean | ReducedMotionSource = false,
) {
  return {
    ...native,
    nativeHost: adapter,
    resolveElement: () => 'div',
    useClassName: false,
    getTokens: () => ({}),
    motion: { clock, reducedMotion },
  }
}

const host = (testId: string) =>
  document.querySelector(`[data-testid="${testId}"]`) as object

test('a native part plays its system animation on the config clock', () => {
  painted.clear()
  const clock = createTestClock()
  render(
    <ConfigProvider config={nativeConfig(clock)}>
      <S still={false} paused={false}>
        <S.Card data-testid="card" />
      </S>
    </ConfigProvider>,
  )
  const card = host('card')
  expect(painted.get(card)).toMatchObject({
    opacity: 0,
    transform: [{ translateY: 10 }],
  })
  clock.advance(48)
  expect(painted.get(card)?.['opacity']).toBeCloseTo(0.48)
  clock.advance(100)
  expect(clock.pending).toBe(0)
})

test('a re-render that keeps the animation keeps it playing; a variant that stops it disposes it', () => {
  painted.clear()
  const clock = createTestClock()
  const config = nativeConfig(clock)
  const tree = (still: boolean, label: string) => (
    <ConfigProvider config={config}>
      <S still={still} paused={false}>
        <S.Card data-testid="card" aria-label={label} />
      </S>
    </ConfigProvider>
  )
  const view = render(tree(false, 'a'))
  clock.advance(48)
  view.rerender(tree(false, 'b'))
  clock.frame()
  // Still mid-flight, not started again from opacity 0.
  expect(painted.get(host('card'))?.['opacity']).toBeGreaterThan(0.48)
  view.rerender(tree(true, 'b'))
  clock.advance(200)
  expect(clock.pending).toBe(0)
})

test('$dynamic animation timing retimes one instance on native', () => {
  painted.clear()
  const clock = createTestClock()
  render(
    <ConfigProvider config={nativeConfig(clock)}>
      <S still={false} paused={false}>
        <S.Card data-testid="late" $dynamic={{ animationDelay: 200 }} />
      </S>
    </ConfigProvider>,
  )
  const late = host('late')
  // A backwards fill holds the first frame through the delay.
  clock.advance(160)
  expect(painted.get(late)?.['opacity']).toBe(0)
  clock.advance(80)
  expect(painted.get(late)?.['opacity']).toBeGreaterThan(0)
  // The host never receives the CSS timing field.
  expect(painted.get(late)).not.toHaveProperty('animationDelay')
})

test('a new $dynamic delay on a part that already played does not play it again', () => {
  painted.clear()
  const clock = createTestClock()
  const config = nativeConfig(clock)
  // A list item's stagger delay follows its place, which moves when the list reorders.
  const tree = (delay: number) => (
    <ConfigProvider config={config}>
      <S still={false} paused={false}>
        <S.Card data-testid="item" $dynamic={{ animationDelay: delay }} />
      </S>
    </ConfigProvider>
  )
  const view = render(tree(0))
  clock.advance(200)
  const rest = painted.get(host('item'))?.['opacity']
  expect(rest).not.toBe(0)
  view.rerender(tree(120))
  clock.frame()
  // Not back at the first frame: the item stays drawn where it is.
  expect(painted.get(host('item'))?.['opacity']).toBe(rest)
  expect(clock.pending).toBe(0)
})

test('a new $dynamic delay mid-flight plays on from where it is', () => {
  painted.clear()
  const clock = createTestClock()
  const config = nativeConfig(clock)
  const tree = (delay: number) => (
    <ConfigProvider config={config}>
      <S still={false} paused={false}>
        <S.Card data-testid="moving" $dynamic={{ animationDelay: delay }} />
      </S>
    </ConfigProvider>
  )
  const view = render(tree(0))
  clock.advance(48)
  view.rerender(tree(120))
  clock.frame()
  expect(painted.get(host('moving'))?.['opacity']).toBeGreaterThan(0.48)
})

test('a paused play state holds the native player at its frame', () => {
  painted.clear()
  const clock = createTestClock()
  const config = nativeConfig(clock)
  const tree = (paused: boolean) => (
    <ConfigProvider config={config}>
      <S still={false} paused={paused}>
        <S.Dot data-testid="dot" />
      </S>
    </ConfigProvider>
  )
  const view = render(tree(false))
  clock.advance(32)
  const at = painted.get(host('dot'))?.['opacity']
  view.rerender(tree(true))
  clock.advance(32)
  expect(painted.get(host('dot'))?.['opacity']).toBe(at)
  view.rerender(tree(false))
  clock.advance(16)
  expect(painted.get(host('dot'))?.['opacity']).not.toBe(at)
})

test('under the reduced-motion preference a resting animation plays nothing', () => {
  painted.clear()
  const clock = createTestClock()
  const reduced = preference(true)
  render(
    <ConfigProvider config={nativeConfig(clock, reduced.source)}>
      <S still={false} paused={false}>
        <S.Dot data-testid="dot" />
      </S>
    </ConfigProvider>,
  )
  expect(clock.pending).toBe(0)
  reduced.set(false)
  expect(clock.pending).toBe(1)
})

test('unmounting a part disposes its player', async () => {
  painted.clear()
  const clock = createTestClock()
  const view = render(
    <ConfigProvider config={nativeConfig(clock)}>
      <S still={false} paused={false}>
        <S.Dot data-testid="dot" />
      </S>
    </ConfigProvider>,
  )
  clock.frame()
  view.unmount()
  await Promise.resolve()
  clock.advance(100)
  expect(clock.pending).toBe(0)
})

test('on the web, $dynamic animation timing in milliseconds is written as CSS time', () => {
  render(
    <ConfigProvider
      config={{ ...web, useClassName: false, getTokens: () => ({}) }}
    >
      <S still={false} paused={false}>
        <S.Card
          data-testid="web-card"
          $dynamic={{ animationDelay: 210, animationDuration: 900 }}
        />
      </S>
    </ConfigProvider>,
  )
  const card = host('web-card') as HTMLElement
  expect(card.style.animationDelay).toBe('210ms')
  expect(card.style.animationDuration).toBe('900ms')
})

test('a TonedProvider host carries the motion clock and reduced-motion preference to native players', () => {
  painted.clear()
  const clock = createTestClock()
  const renderer = createRenderer(system, {
    backend: nativeBackend,
    tokens: {},
  })
  const reduced = preference(false)
  render(
    <TonedProvider
      renderer={renderer}
      host={{
        ...native,
        nativeHost: adapter,
        resolveElement: () => 'div',
        motion: { clock, reducedMotion: reduced.source },
      }}
    >
      <S still={false} paused={false}>
        <S.Dot data-testid="dot" />
      </S>
    </TonedProvider>,
  )
  expect(clock.pending).toBe(1)
  reduced.set(true)
  expect(clock.pending).toBe(0)
})

test('a configured motion driver plays the animation off the JavaScript thread', () => {
  painted.clear()
  const clock = createTestClock()
  const handed: NativeAnimation[] = []
  const styles: unknown[] = []
  const driven = new Map<unknown, unknown>()
  const driver: NativeMotionDriver = {
    element: (target) => {
      const known = driven.get(target)
      if (known) return known
      const Driven = ({ style, ...props }: Record<string, unknown>) => {
        styles.push(style)
        return <div {...props} data-driven="" />
      }
      driven.set(target, Driven)
      return Driven
    },
    style: (animation) => {
      handed.push(animation)
      return { animationName: animation.name, animationDelay: animation.delay }
    },
  }
  const tree = (label: string) => (
    <ConfigProvider
      config={{ ...nativeConfig(clock), motion: { clock, driver } }}
    >
      <S still={false} paused={false}>
        <S.Card
          data-testid="driven"
          aria-label={label}
          $dynamic={{ animationDelay: 200 }}
        />
      </S>
    </ConfigProvider>
  )
  const view = render(tree('a'))
  const card = host('driven') as HTMLElement
  // The driver's element renders the part, with the animation as its style.
  expect(card.hasAttribute('data-driven')).toBe(true)
  expect(handed.at(-1)).toMatchObject({ name: 'rise', delay: 200 })
  expect(styles.at(-1)).toEqual([
    expect.anything(),
    { animationName: 'rise', animationDelay: 200 },
  ])
  // Toned's player writes no frames and keeps no clock.
  expect(clock.pending).toBe(0)
  expect(painted.get(card)?.['opacity']).toBeUndefined()
  // A re-render hands the driver the same style, so it does not start again.
  view.rerender(tree('b'))
  expect((styles.at(-1) as unknown[])[1]).toBe((styles.at(-2) as unknown[])[1])
})

test('under the reduced-motion preference a driver is not handed a resting animation', () => {
  const clock = createTestClock()
  const handed: NativeAnimation[] = []
  const driver: NativeMotionDriver = {
    element: (target) => target,
    style: (animation) => {
      handed.push(animation)
      return {}
    },
  }
  render(
    <ConfigProvider
      config={{
        ...nativeConfig(clock),
        motion: { clock, reducedMotion: true, driver },
      }}
    >
      <S still={false} paused={false}>
        <S.Card data-testid="still-driven" />
      </S>
    </ConfigProvider>,
  )
  expect(handed).toEqual([])
})

test('the ref of each render reaches the host when the animated component keeps its first ref', () => {
  const clock = createTestClock()
  const driven = new Map<unknown, unknown>()
  const driver: NativeMotionDriver = {
    element: (target) => {
      const known = driven.get(target)
      if (known) return known
      // An animated component: it attaches the first ref it is given and keeps it.
      const Once = (props: Record<string, unknown>) => {
        const { ref, style: _style, ...rest } = props
        const [kept] = useState(() => ref as (node: unknown) => void)
        const attach = useCallback((node: unknown) => kept(node), [kept])
        return <div {...rest} ref={attach} />
      }
      driven.set(target, Once)
      return Once
    },
    style: () => ({}),
  }
  const config = { ...nativeConfig(clock), motion: { clock, driver } }
  const seen: string[] = []
  const tree = (label: string) => (
    <ConfigProvider config={config}>
      <S still={false} paused={false}>
        <S.Card
          data-testid="once"
          ref={(node: unknown) => {
            if (node) seen.push(label)
          }}
        />
      </S>
    </ConfigProvider>
  )
  const view = render(tree('a'))
  view.rerender(tree('b'))
  expect(seen).toEqual(['a', 'b'])
})
