// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { defineSystem, getConfig, setConfig } from '@toned/core'
import type { NativeHostAdapter } from '@toned/core/stylesheet'
import * as React from 'react'
import { afterEach, expect, test } from 'vitest'

import { ConfigProvider, createElements, useLiveStyle } from './index.ts'
import native from './react-native.ts'
import web from './react-web.ts'

const original = { ...getConfig() }
afterEach(() => {
  cleanup()
  setConfig(original)
})

const runtimeWeb = () =>
  setConfig({
    ...web,
    getTokens: () => ({}),
    useClassName: false,
    mediaMode: false,
    pseudoMode: 'runtime',
  })

test('$dynamic values are declared with the part, under the caller style', () => {
  runtimeWeb()
  const S = createElements(
    defineSystem({}).stylesheet({
      Root: { $kind: 'view', $style: { opacity: 1, left: 0 } },
    }),
  )
  const view = render(
    <S.Root
      data-testid="root"
      $dynamic={{ left: 12, top: 4 }}
      style={{ top: 8 }}
    />,
  )
  const node = view.getByTestId('root')
  expect(node.style.left).toBe('12px')
  // A caller's own style still wins over the part's values.
  expect(node.style.top).toBe('8px')
  expect(node.style.opacity).toBe('1')
  view.rerender(<S.Root data-testid="root" $dynamic={{ left: 20 }} />)
  expect(node.style.left).toBe('20px')
})

test('a live style patches its host without a React render, and wins over state writes', () => {
  runtimeWeb()
  const S = createElements(
    defineSystem({}).stylesheet({
      Root: {
        $kind: 'view',
        $style: { opacity: 1 },
        ':hover': { $style: { width: 40 } },
      },
    }),
  )
  let renders = 0
  const box: {
    handle?: ReturnType<typeof useLiveStyle<{ opacity: number; left: number }>>
  } = {}
  function Bar() {
    renders++
    const live = useLiveStyle({ opacity: 0, left: 0 })
    React.useEffect(() => {
      box.handle = live
    })
    return <S.Root data-testid="bar" $dynamic={live} />
  }
  const view = render(<Bar />)
  const node = view.getByTestId('bar')
  // First paint carries the live value, so server markup and the first frame agree.
  expect(node.style.opacity).toBe('0')
  const before = renders
  act(() => box.handle!.set({ opacity: 0.5 }))
  expect(node.style.opacity).toBe('0.5')
  act(() => box.handle!.set({ left: 30 }))
  expect(node.style.left).toBe('30px')
  expect(node.style.opacity).toBe('0.5')
  expect(renders).toBe(before)
  expect(box.handle!.get()).toEqual({ opacity: 0.5, left: 30 })
  // A state the part declares rewrites the host; the live value survives it.
  fireEvent.mouseEnter(node)
  expect(node.style.width).toBe('40px')
  expect(node.style.opacity).toBe('0.5')
  fireEvent.mouseLeave(node)
  expect(node.style.opacity).toBe('0.5')
  // A later render declares the current value, not the first.
  view.rerender(<Bar />)
  expect(node.style.opacity).toBe('0.5')
  expect(node.style.left).toBe('30px')
  // Undefined removes a value: the host and later renders no longer carry it.
  act(() => box.handle!.set({ left: undefined }))
  expect(node.style.left).toBe('')
  expect(box.handle!.get()).toEqual({ opacity: 0.5 })
  view.rerender(<Bar />)
  expect(node.style.left).toBe('')
  expect(node.style.opacity).toBe('0.5')
})

test('one live style drives every part it is given to, and stops at unmount', () => {
  runtimeWeb()
  const S = createElements(
    defineSystem({}).stylesheet({ A: { $kind: 'view' }, B: { $kind: 'view' } }),
  )
  const box: { handle?: ReturnType<typeof useLiveStyle<{ opacity: number }>> } =
    {}
  function Pair({ both }: { both: boolean }) {
    const live = useLiveStyle({ opacity: 1 })
    React.useEffect(() => {
      box.handle = live
    })
    return (
      <S>
        <S.A data-testid="a" $dynamic={live} />
        {both && <S.B data-testid="b" $dynamic={live} />}
      </S>
    )
  }
  const view = render(<Pair both />)
  act(() => box.handle!.set({ opacity: 0.25 }))
  expect(view.getByTestId('a').style.opacity).toBe('0.25')
  expect(view.getByTestId('b').style.opacity).toBe('0.25')
  view.rerender(<Pair both={false} />)
  act(() => box.handle!.set({ opacity: 0.75 }))
  expect(view.getByTestId('a').style.opacity).toBe('0.75')
  view.unmount()
  // Writes after unmount reach no host and do not throw.
  box.handle!.set({ opacity: 0.1 })
})

test('native: a live style patches the registered native host', () => {
  const host = { style: {} as Record<string, unknown> }
  const patches: Array<Record<string, unknown>> = []
  const adapter: NativeHostAdapter = {
    id: 'live-native-fixture',
    renderer: 'custom',
    version: '1',
    accepts: (target) => target === host,
    patch: (_, props) => {
      patches.push(props)
      Object.assign(host.style, props['style'])
    },
    resetStyle: () => null,
    resetProp: () => null,
  }
  const FixtureHost = React.forwardRef<object, { style?: object }>(
    function FixtureHost(props, ref) {
      React.useLayoutEffect(() => {
        Object.assign(host.style, props.style)
      }, [props.style])
      React.useImperativeHandle(ref, () => host, [])
      return null
    },
  )
  const S = createElements(
    defineSystem({ id: 'live-native', tokens: {} }).stylesheet({
      Root: { $style: { opacity: 1 } },
    }),
  )
  const box: { handle?: ReturnType<typeof useLiveStyle<{ height: number }>> } =
    {}
  function App() {
    const live = useLiveStyle({ height: 10 })
    React.useEffect(() => {
      box.handle = live
    })
    return <S.Root $dynamic={live} />
  }
  render(
    <ConfigProvider
      config={{
        ...native,
        nativeHost: adapter,
        resolveElement: () => FixtureHost,
        useClassName: false,
        getTokens: () => ({}),
      }}
    >
      <App />
    </ConfigProvider>,
  )
  expect(host.style['height']).toBe(10)
  patches.length = 0
  act(() => box.handle!.set({ height: 64 }))
  expect(host.style['height']).toBe(64)
  expect(host.style['opacity']).toBe(1)
  expect(patches).toEqual([{ style: { height: 64 } }])
  // An unchanged value writes nothing.
  act(() => box.handle!.set({ height: 64 }))
  expect(patches).toHaveLength(1)
})

test('native: an animated style is handed to the host untouched, after the part and caller styles', () => {
  const seen: unknown[] = []
  const Probe = React.forwardRef<object, { style?: unknown }>(
    function Probe(props, ref) {
      seen.push(props.style)
      React.useImperativeHandle(ref, () => ({}), [])
      return null
    },
  )
  const S = createElements(
    defineSystem({ id: 'animated-native', tokens: {} }).stylesheet({
      Cover: { $style: { position: 'absolute', top: 0 } },
    }),
  )
  // An animated library's style handle: only the library may read it, so it is never spread.
  const handle = { viewDescriptors: new Set() }
  render(
    <ConfigProvider
      config={{
        ...native,
        nativeHost: {
          id: 'animated-native-fixture',
          renderer: 'custom',
          version: '1',
          accepts: () => true,
          patch: () => {},
          resetStyle: () => null,
          resetProp: () => null,
        },
        resolveElement: () => Probe,
        useClassName: false,
        getTokens: () => ({}),
      }}
    >
      <S.Cover $animated={handle} style={{ left: 2 }} />
    </ConfigProvider>,
  )
  const style = seen.at(-1) as unknown[]
  expect(Array.isArray(style)).toBe(true)
  expect(style[0]).toEqual({ position: 'absolute', top: 0, left: 2 })
  expect(style[1]).toBe(handle)
})
