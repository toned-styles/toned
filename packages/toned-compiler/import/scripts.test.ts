import { expect, test } from 'vitest'

import {
  readDynamic,
  renameScriptClasses,
  rewriteScript,
  scriptClassReferences,
  unplacedClassMentions,
} from './scripts.ts'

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
    ";(slides[n].toggleAttribute('data-on', true), slides[n].toggleAttribute('data-go', true))",
    ";(slides[cur].toggleAttribute('data-on', false), slides[cur].toggleAttribute('data-was', true))",
    "nav.toggleAttribute('data-scrolled', false)",
    "if (card.hasAttribute('data-sw')) card.classList.add(cls)",
    "d.setAttribute('aria-current', String(i === n)); card.dataset.k = c; img.hidden = true",
    "el.className = 'x'",
  ])
  expect(out.rewritten).toBe(7)
  expect(out.unrewritten.map((u) => [u.line, u.reason])).toEqual([
    [16, 'class name is not a literal: card.classList.add(cls)'],
  ])
})

test('a rewritten call that starts a line stays its own statement', () => {
  const states = new Set(['on', 'go', 'was'])
  const script = `const a = el
a.classList.add('on', 'go')
a.classList.replace('on', 'was')
if (a) { a.classList.add('on', 'go') }`
  const out = rewriteScript(script, states, 1)
  const attributes = new Set<string>()
  const el = {
    toggleAttribute: (name: string, force: boolean) => {
      if (force) attributes.add(name)
      else attributes.delete(name)
    },
  }
  new Function('el', out.code)(el)
  expect([...attributes].sort()).toEqual(['data-go', 'data-on', 'data-was'])
  expect(out.code.split('\n').at(-1)).toBe(
    "if (a) { (a.toggleAttribute('data-on', true), a.toggleAttribute('data-go', true)) }",
  )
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

const reads = `// the menu closes when a person taps outside it, and by default
const MEDIA = 'img.photo, video'
const box = el.querySelector(':scope > .grain.box')
el.className = 'orgs-orb ' + side
g.className = box ? 'grain box' : 'grain'
host.innerHTML = '<span class="ri-label big">' + text + '</span>'
document.querySelectorAll(\`.card[data-k="\${k}"]\`)
el.setAttribute('class', 'tick')
if (el.classList.contains('ios')) el.classList.replace('on', 'was')
const note = "a by and now"
const file = '/assets/orb.js'
const name = 'ring.glb'
`

test('class references: selector strings and class markup, not prose or comments', () => {
  expect([...scriptClassReferences(reads)].sort()).toEqual([
    'big',
    'box',
    'card',
    'grain',
    'ios',
    'on',
    'orgs-orb',
    'photo',
    'ri-label',
    'tick',
    'was',
  ])
})

test('a prefix renames each reference where the script reads or writes it, and nothing else', () => {
  expect(renameScriptClasses(reads, (name) => `hq-${name}`)).toBe(
    `// the menu closes when a person taps outside it, and by default
const MEDIA = 'img.hq-photo, video'
const box = el.querySelector(':scope > .hq-grain.hq-box')
el.className = 'hq-orgs-orb ' + side
g.className = box ? 'hq-grain hq-box' : 'hq-grain'
host.innerHTML = '<span class="hq-ri-label hq-big">' + text + '</span>'
document.querySelectorAll(\`.hq-card[data-k="\${k}"]\`)
el.setAttribute('class', 'hq-tick')
if (el.classList.contains('hq-ios')) el.classList.replace('hq-on', 'hq-was')
const note = "a by and now"
const file = '/assets/orb.js'
const name = 'ring.glb'
`,
  )
})

test('a class named where the import cannot tell a selector from text is listed', () => {
  const code =
    "const a = '.grain'\nconst css = `\n.hint { inset: 0 }\n.grain { opacity: .5 }`\nconst y = `${p.hint - m.grain}px`\n"
  expect(unplacedClassMentions(code, new Set(['hint', 'grain']))).toEqual([
    { line: 2, name: 'hint' },
    { line: 3, name: 'grain' },
  ])
})

test('a state class in a selector string is its data attribute', () => {
  const result = rewriteScript(
    "const d = $('.draw', halo), on = document.querySelectorAll('.tab.on > a, :not(.on)')\nconst t = 'on'\n",
    new Set(['draw', 'on']),
    0,
  )
  expect(result.code).toBe(
    "const d = $('[data-draw]', halo), on = document.querySelectorAll('.tab[data-on] > a, :not([data-on])')\nconst t = 'on'\n",
  )
})

test('a state class in markup a script builds is reported, not rewritten', () => {
  const result = rewriteScript(
    'box.innerHTML = \'<a class="tab on">x</a>\'\n',
    new Set(['on']),
    3,
  )
  expect(result.code).toBe('box.innerHTML = \'<a class="tab on">x</a>\'\n')
  expect(result.unrewritten).toEqual([
    {
      line: 3,
      reason:
        'state class .on in markup the script builds; the stylesheet reads [data-on]',
    },
  ])
})

test("a class the script's own stylesheet reads stays a class in that script", () => {
  const code =
    "const css = `.label.on { opacity: 1 }`\nlab.classList.toggle('on', show)\nel.classList.add('ready')\n"
  const result = rewriteScript(code, new Set(['on', 'ready']), 1)
  expect(result.code).toBe(
    "const css = `.label.on { opacity: 1 }`\nlab.classList.toggle('on', show)\nel.toggleAttribute('data-ready', true)\n",
  )
  expect(result.unrewritten).toEqual([
    { line: 2, reason: "stays a class: the script's own stylesheet reads .on" },
  ])
})

test('shader source is not a stylesheet: its swizzles name no class', () => {
  const code =
    'export const FS = /* glsl */ `\nint a = int(c.a * 255.0);\n`\nconst css = `.a { opacity: 0 }`\n'
  expect(unplacedClassMentions(code, new Set(['a']))).toEqual([
    { line: 3, name: 'a' },
  ])
})

test('a className write is listed only when it may set a state the import cannot write', () => {
  const code =
    "c.className = 'orb'\ng.className = big ? 'grain box' : 'grain'\nn.className = 'tab on'\nm.className = 'tab ' + kind\n"
  expect(rewriteScript(code, new Set(['on']), 1).unrewritten).toEqual([
    { line: 4, reason: "className write: m.className = 'tab ' + kind" },
  ])
})

test('a constant className write sets its states as attributes beside the other classes; on an element the script makes, with no other class, it sets only them', () => {
  const code =
    "n.className = 'tab on'\nconst ni = new Image(); ni.className = 'out'; vis.appendChild(ni)\n"
  const out = rewriteScript(code, new Set(['on', 'out']), 1)
  expect(out.code).toBe(
    "n.className = 'tab'; n.toggleAttribute('data-on', true)\nconst ni = new Image(); ni.toggleAttribute('data-out', true); vis.appendChild(ni)\n",
  )
  expect(out.unrewritten).toEqual([])
})

test("a quote in a comment opens no string: a name's scope still ends where its block does", () => {
  const { placed } = readDynamic([
    `// the ring's metal
function shadow(THREE) {
  const c = document.createElement('canvas')
  return new THREE.CanvasTexture(c)
}
function tint(a) {
  for (let i = 0; i < 3; i++)
    for (let c = 0; c < 3; c++) a.setComponent(i, c, 1)
}`,
  ])
  expect(placed!.fragments).toEqual([])
})

test('a class value with an expression in it is listed: its classes stay as written', () => {
  const code = [
    'const at = n.at',
    'box.innerHTML = `<span class="ann ${at}">${n.text}</span>`',
    "el.className = 'card ' + kind",
    'ok.innerHTML = `<b class="ann">${n.text}</b>`',
  ].join('\n')
  expect(rewriteScript(code, new Set(), 1).unrewritten).toEqual([
    {
      line: 2,
      reason:
        'class value "ann ${at}" has an expression in it; the import cannot give it a part, so it keeps these classes',
    },
    { line: 3, reason: "className write: el.className = 'card ' + kind" },
  ])
})
