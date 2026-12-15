import { cleanup, render } from '@testing-library/react'
// @vitest-environment happy-dom
import type { Variants } from '@toned/core'
import { defineSystem } from '@toned/core'
import type { NativeHostAdapter } from '@toned/core/stylesheet'
import * as React from 'react'
import { afterEach, expect, test } from 'vitest'

import { ConfigProvider, createElements, styleByProps } from './index.ts'
import native from './react-native.ts'
import web from './react-web.ts'

afterEach(cleanup)

const system = defineSystem({ id: 'class-parts', tokens: {} })

const sheet = system
  .stylesheet({ Fill: { $style: { flexGrow: 1, opacity: 1 } } })
  .variants(($: Variants<{ dim: boolean }>) => ({
    [$.dim(true)]: { Fill: { $style: { opacity: 0.5 } } },
  }))
const S = createElements(sheet)

/** A component React gives an instance to, not a host: what a ref receives
 * from React Native's KeyboardAvoidingView, expo-blur's BlurView and the like. */
const seen: Array<Record<string, unknown>> = []
class Avoiding extends React.Component<{
  style?: unknown
  className?: string
  children?: React.ReactNode
}> {
  override render() {
    seen.push({ ...this.props })
    return null
  }
}

const adapter: NativeHostAdapter = {
  id: 'class-parts-fixture',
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

test('a class component is styled as a part through its props on native, and follows its variants', () => {
  seen.length = 0
  const instance = React.createRef<Avoiding>()
  const wrap = (dim: boolean) => (
    <ConfigProvider config={nativeConfig}>
      <S dim={dim}>
        <S.Fill as={Avoiding} ref={instance} />
      </S>
    </ConfigProvider>
  )
  const view = render(wrap(false))
  expect(lastStyle()).toMatchObject({ flexGrow: 1, opacity: 1 })
  expect(instance.current).toBeInstanceOf(Avoiding)
  view.rerender(wrap(true))
  expect(lastStyle()).toMatchObject({ flexGrow: 1, opacity: 0.5 })
})

test('a function component that wraps a class is declared with styleByProps', () => {
  seen.length = 0
  const Wrapped = styleByProps(function Wrapper(props: {
    style?: unknown
    ref?: React.Ref<Avoiding>
  }) {
    return <Avoiding {...props} />
  })
  const instance = React.createRef<Avoiding>()
  render(
    <ConfigProvider config={nativeConfig}>
      <S dim={false}>
        <S.Fill as={Wrapped} ref={instance} />
      </S>
    </ConfigProvider>,
  )
  expect(lastStyle()).toMatchObject({ flexGrow: 1, opacity: 1 })
  expect(instance.current).toBeInstanceOf(Avoiding)
})

test('on the web a class component receives the part class and style, and no host ref', () => {
  seen.length = 0
  render(
    <ConfigProvider
      config={{ ...web, useClassName: false, getTokens: () => ({}) }}
    >
      <S dim={false}>
        <S.Fill as={Avoiding} />
      </S>
    </ConfigProvider>,
  )
  const props = seen.at(-1)!
  expect(props['ref']).toBeUndefined()
  expect(lastStyle()).toMatchObject({ opacity: 1 })
})

test('a part toned updates on a mounted host is refused on a class component, naming why', () => {
  const pressed = system.stylesheet({
    Fill: { $style: { opacity: 1 }, ':active': { $style: { opacity: 0.7 } } },
  })
  const P = createElements(pressed)
  expect(() =>
    render(
      <ConfigProvider config={nativeConfig}>
        <P>
          <P.Fill as={Avoiding} />
        </P>
      </ConfigProvider>,
    ),
  ).toThrow(/Avoiding.*Fill.*:active/)
})
