import { expect, test } from 'vitest'

import { attr, classes, readPage, walk } from './html.ts'

const html = `<!doctype html>
<html>
<head>
<link rel="stylesheet" href="/a.css">
<link rel="preconnect" href="https://x">
<style id="one">
.a { color: red }
</style>
<script>document.documentElement.classList.add('js')</script>
</head>
<body>
<div class="strip"><b>hi</b></div>
<header class="nav" id="nav"><a href="/">Home</a></header>
<main>
  <section class="sec" id="hero" style="padding-top:0">x</section>
  <section class="sec">y</section>
  <section class="sec">z</section>
</main>
<footer class="foot"></footer>
<script src="/x.js" type="module"></script>
</body>
</html>`

test('reads stylesheets, scripts, inline styles and sections in document order', () => {
  const page = readPage(html)
  expect(page.links).toEqual([{ href: '/a.css', line: 4 }])
  expect(page.styles).toEqual([
    { text: '\n.a { color: red }\n', line: 6, id: 'one' },
  ])
  expect(page.scripts.map((s) => [s.line, s.src, s.text])).toEqual([
    [9, undefined, "document.documentElement.classList.add('js')"],
    [20, '/x.js', ''],
  ])
  expect(
    page.inlineStyles.map((s) => [s.value, s.line, attr(s.element, 'id')]),
  ).toEqual([['padding-top:0', 15, 'hero']])
  expect(page.sections.map((s) => s.name)).toEqual([
    'strip',
    'nav',
    'hero',
    'sec',
    'sec-2',
    'foot',
    'document',
  ])
  expect(page.sections.at(-1)!.elements!.map((e) => e.tag)).toEqual([
    'html',
    'body',
  ])
  const nav = page.sections[1]!.element
  expect(classes(nav)).toEqual(['nav'])
  expect([...walk(nav)].map((e) => e.tag)).toEqual(['header', 'a'])
  expect(nav.parent?.tag).toBe('body')
})

test('reads <noscript> content as markup, the way a browser without scripts does', () => {
  const page = readPage(`<!doctype html><html><body><section class="s">
<noscript><span class="njsw"><label class="opt"><input type="radio" name="f"></label></span></noscript>
</section></body></html>`)
  const noscript = [...walk(page.sections[0]!.element)].find(
    (element) => element.tag === 'noscript',
  )!
  expect(
    [...walk(noscript)].map((element) => [element.tag, classes(element)]),
  ).toEqual([
    ['noscript', []],
    ['span', ['njsw']],
    ['label', ['opt']],
    ['input', []],
  ])
})

test('refuses a stylesheet that applies only without scripts', () => {
  expect(() =>
    readPage(
      `<!doctype html><html><head><noscript><style>.a{color:red}</style></noscript></head><body></body></html>`,
    ),
  ).toThrow(/<style> inside <noscript> \(line 1\) applies only without scripts/)
})
