import { expect, test } from 'vitest'

import { readPage, walk } from './html.ts'
import { compileMatcher } from './match.ts'

const page = readPage(`<!doctype html><html><body>
<header class="nav"><nav class="links"><a href="/a" data-k="x y">A</a><span><a href="/b">B</a></span></nav></header>
<section class="sec dark" id="ring"><h2 lang="en-GB">T</h2></section>
</body></html>`)
const all = [...walk(page.root)]
const hits = (selector: string) => {
  const match = compileMatcher(selector)
  return all
    .filter(match)
    .map((e) => `${e.tag}${e.attrs.find(([k]) => k === 'href')?.[1] ?? ''}`)
}

test('descendant and child combinators', () => {
  expect(hits('.nav a')).toEqual(['a/a', 'a/b'])
  expect(hits('.links > a')).toEqual(['a/a'])
  expect(hits('header .links > a')).toEqual(['a/a'])
  expect(hits('.nav > a')).toEqual([])
})

test('compound classes, ids and attribute operators', () => {
  expect(hits('.sec.dark')).toEqual(['section'])
  expect(hits('#ring h2')).toEqual(['h2'])
  expect(hits('.sec.light')).toEqual([])
  expect(hits('[data-k~=y]')).toEqual(['a/a'])
  expect(hits('[lang|=en]')).toEqual(['h2'])
  expect(hits('a[href^="/b"]')).toEqual(['a/b'])
  expect(hits('a[href$=a]')).toEqual(['a/a'])
  expect(hits('[href*="/"]')).toEqual(['a/a', 'a/b'])
})
