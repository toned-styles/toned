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

const lists = readPage(`<!doctype html><html><body>
<div class="terms"><div>1</div><p>x</p><div>2</div><div>3</div></div>
<div class="bstage"><div class="picker" id="in"></div></div>
<div class="picker" id="out"></div>
</body></html>`)
const listHits = (selector: string) => {
  const match = compileMatcher(selector)
  return [...walk(lists.root)]
    .filter(match)
    .map((e) =>
      [e.tag, e.attrs.find(([k]) => k === 'id')?.[1], textOf(e)]
        .filter(Boolean)
        .join(':'),
    )
}
const textOf = (e: { children: { type: string; value?: string }[] }) =>
  e.children.find((c) => c.type === 'text')?.value ?? ''

test('sibling combinators are the markup to decide', () => {
  expect(listHits('.terms div + div')).toEqual(['div:3'])
  expect(listHits('.terms div ~ div')).toEqual(['div:2', 'div:3'])
  expect(listHits('.terms p + div')).toEqual(['div:2'])
  expect(listHits('.terms > div + p')).toEqual(['p:x'])
})

test('a :not() of a static selector is the markup to decide; a state is not', () => {
  expect(listHits('.picker:not(.bstage .picker)')).toEqual(['div:out'])
  expect(listHits('.picker:not(#out)')).toEqual(['div:in'])
  expect(listHits('.picker:not(:hover)')).toEqual(['div:in', 'div:out'])
})
