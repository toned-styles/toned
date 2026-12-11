import { expect, test } from 'vitest'

import { readDynamic, rewriteScript } from './scripts.ts'

const source = `document.documentElement.classList.add('js')
beats.forEach((el, i) => { el.classList.toggle('on', i === b) })
hero.classList.add('in')
slides[n].classList.add('on', 'go')
slides[cur].classList.replace('on', 'was')
nav.classList.remove('scrolled')
if (card.classList.contains('sw')) card.classList.add(cls)
d.setAttribute('aria-current', String(i === n)); card.dataset.k = c; img.hidden = true
el.className = 'x'`

test('reads the classes and attributes scripts change', () => {
  const dynamic = readDynamic([source])
  expect([...dynamic.stateClasses].sort()).toEqual(
    ['go', 'in', 'js', 'on', 'scrolled', 'was'].sort(),
  )
  expect([...dynamic.documentClasses]).toEqual(['js'])
  expect([...dynamic.dynamicAttributes].sort()).toEqual(
    ['aria-current', 'data-k', 'hidden'].sort(),
  )
})

test('class toggles that match a state become data attributes; the rest is listed', () => {
  const states = new Set(['js', 'on', 'in', 'go', 'was', 'scrolled', 'sw'])
  const out = rewriteScript(source, states, 10)
  expect(out.code.split('\n')).toEqual([
    "document.documentElement.toggleAttribute('data-js', true)",
    "beats.forEach((el, i) => { el.toggleAttribute('data-on', i === b) })",
    "hero.toggleAttribute('data-in', true)",
    "(slides[n].toggleAttribute('data-on', true), slides[n].toggleAttribute('data-go', true))",
    "(slides[cur].toggleAttribute('data-on', false), slides[cur].toggleAttribute('data-was', true))",
    "nav.toggleAttribute('data-scrolled', false)",
    "if (card.hasAttribute('data-sw')) card.classList.add(cls)",
    "d.setAttribute('aria-current', String(i === n)); card.dataset.k = c; img.hidden = true",
    "el.className = 'x'",
  ])
  expect(out.rewritten).toBe(7)
  expect(out.unrewritten.map((u) => [u.line, u.reason])).toEqual([
    [16, 'class name is not a literal: card.classList.add(cls)'],
    [18, 'className write: el.className ='],
  ])
})

test('a multi-class call on a receiver with a call in it is listed, not rewritten', () => {
  const out = rewriteScript(
    "$('.x').classList.add('on', 'go')",
    new Set(['on', 'go']),
    1,
  )
  expect(out.code).toBe("$('.x').classList.add('on', 'go')")
  expect(out.unrewritten[0]!.reason).toMatch(/receiver/)
})

test('a variable holding document.documentElement is the document', () => {
  const dynamic = readDynamic([
    "var r=document.documentElement,d='ring';r.classList.add('js');r.dataset.dev=d",
  ])
  expect([...dynamic.documentClasses]).toEqual(['js'])
  expect([...dynamic.documentAttributes]).toEqual(['data-dev'])
})

test('a class a script only reads is not a state: nothing writes it', () => {
  const dynamic = readDynamic([
    `if (p.classList.contains('ios')) go()
q.classList.toggle('open')
if (q.classList.contains('open')) shut()`,
  ])
  expect([...dynamic.stateClasses]).toEqual(['open'])
  expect([...(dynamic.built ?? [])]).toEqual(['.open'])
})
