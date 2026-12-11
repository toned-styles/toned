// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest'

import { carousel, reveal, tabs } from '../families/index.ts'
import {
  pointer,
  createHost,
  holds,
  intersection,
  roving,
  swipe,
} from './host.ts'

afterEach(() => {
  document.body.innerHTML = ''
})

const mount = (html: string): HTMLElement => {
  document.body.innerHTML = html
  const root = document.body.firstElementChild
  if (!(root instanceof HTMLElement)) throw new Error('no root')
  return root
}

describe('createHost', () => {
  test('a host with only the features a behaviour uses binds it', () => {
    const root = mount(
      '<div><p data-part="reveal.Item">a</p><p data-part="reveal.Item">b</p></div>',
    )
    const { attach } = createHost(intersection)
    attach(reveal, root, {}, { IntersectionObserver: null })
    for (const item of root.querySelectorAll('[data-part="reveal.Item"]'))
      expect(item.hasAttribute('data-in')).toBe(true)
  })

  test('a host missing a feature the behaviour uses refuses it, naming what is missing', () => {
    const root = mount('<div><button data-part="tabs.Tab">One</button></div>')
    const { attach } = createHost(pointer)
    expect(() => attach(tabs, root)).toThrow(
      'tabs needs the host features: roving',
    )
  })

  test('a host with the features a carousel uses binds it', () => {
    const root = mount(
      '<div><button data-part="carousel.Next">next</button></div>',
    )
    const { attach } = createHost(pointer, roving, holds, swipe, intersection)
    expect(() =>
      attach(carousel, root, {}, { IntersectionObserver: null }),
    ).not.toThrow()
  })
})
