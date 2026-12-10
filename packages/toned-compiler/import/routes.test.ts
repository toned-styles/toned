import { expect, test } from 'vitest'

import { routePages } from './routes.ts'

const routes = {
  '/directions/b9/': '/next',
  '/directions/b9/order/': '/next/order',
}

test('a link to a mapped page goes to its route, keeping the query and the hash', () => {
  expect(
    routePages(
      '<a href="/directions/b9/order/?device=ring#buy">x</a><a href="/directions/b9/#how">y</a><a href=\'/directions/b9/\'>z</a>',
      routes,
    ),
  ).toBe(
    '<a href="/next/order?device=ring#buy">x</a><a href="/next#how">y</a><a href=\'/next\'>z</a>',
  )
})

test('a script literal that starts with a mapped page is routed too', () => {
  expect(
    routePages('a.href = `/directions/b9/order/?device=${d}#buy`', routes),
  ).toBe('a.href = `/next/order?device=${d}#buy`')
})

test('a path a mapped page only prefixes is left alone', () => {
  const text =
    '<img src="/directions/b9/assets/a.webp"><a href="/directions/b9/orders">'
  expect(routePages(text, routes)).toBe(text)
})
