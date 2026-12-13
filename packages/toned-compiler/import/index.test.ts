import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { expect, test } from 'vitest'

import { importPage } from './index.ts'

const sheet = `
:root { --ink: #1e1b19; --paper: #f6f1ea; --gut: clamp(1.25rem, 1rem + 1vw, 2.5rem); --ease: cubic-bezier(.2,.7,.1,1) }
html { color-scheme: light }
body { margin: 0; font: 16px/1.5 system-ui }
.hero { padding: var(--gut); background: var(--paper); color: var(--ink) }
.hero h1 { font-size: 48px; line-height: 1.1; letter-spacing: -0.02em }
.btn { color: #1f1c1a; border-radius: 8px; transition: color .2s var(--ease) }
.btn:hover { color: rgba(30, 27, 25, .6) }
.menu.open { display: block !important }
.js .reveal { opacity: 0 }
.card:has(img) { gap: 12px }
.chip:has(.ghost) { color: red }
@media (min-width: 48rem) { .hero { padding: 64px } }
@media (prefers-reduced-motion: reduce) { .btn { transition: none } }
@keyframes rise { from { opacity: 0 } to { opacity: 1 } }
.ghost { color: red }
.lift { translate: 0 calc(var(--p) * -4px) }
.note { animation: rise .6s var(--ease) both }
.lift { --d: 2; padding: 13px }
.note { animation-delay: calc(var(--d) * 100ms) }
`

const html = `<!doctype html><html><head>
<link rel="stylesheet" href="site.css">
<link rel="stylesheet" href="https://fonts.example/css">
<style>.note { margin: 0 4px; float: left }</style>
<script>document.documentElement.classList.add('js')</script>
</head><body>
<section class="hero"><h1 class="lift">Title</h1><a class="btn" href="#" style="margin-top: 8px">Go</a>
<p class="note reveal">n</p></section>
<nav class="menu"><button onclick="x()">m</button><div class="card"><img src="a.png" alt=""></div></nav>
<script>
const menu = document.querySelector('.menu')
menu.classList.toggle('open')
document.querySelector(pick()).classList.add(name)
</script>
<script src="app.js"></script>
</body></html>`

const run = () =>
  importPage({
    page: 'index.html',
    html,
    readAsset: (href) => (href === 'site.css' ? sheet : undefined),
  })

test('guarantee 4: every declaration in has exactly one outcome out', () => {
  const { report } = run()
  const counted = (sheet.match(/:[^;{}]+(;|\s*})/g) ?? []).length
  // The font shorthand reads as its five longhands.
  const fonts = (sheet.match(/\bfont:/g) ?? []).length
  expect(report.counts.declarations).toBe(counted + 2 + 1 + 4 * fonts)
  expect(report.counts.outcomes).toBe(report.counts.declarations)
  expect(
    report.counts.token + report.counts.raw + report.counts.structural,
  ).toBe(report.counts.declarations)
  expect(new Set(report.declarations.map((d) => d.id)).size).toBe(
    report.counts.declarations,
  )
})

test('outcomes carry tokens, drift distances and reasons', () => {
  const { report } = run()
  const outcome = (selector: string, property: string) =>
    report.declarations.find(
      (d) => d.selector === selector && d.property === property,
    )?.outcome
  expect(outcome('.btn', 'color')).toMatchObject({
    kind: 'token',
    prop: 'textColor',
    token: 'ink',
    unit: 'ΔE',
  })
  expect(outcome('.btn:hover', 'color')).toMatchObject({
    kind: 'token',
    token: 'ink/60',
  })
  // Importance is settled in the cascade the importer folds: a token.
  expect(outcome('.menu.open', 'display')?.kind).toBe('token')
  // :has() of a tag is a named element state.
  expect(outcome('.card:has(img)', 'gap')).toMatchObject({
    kind: 'token',
    prop: 'gap',
  })
  expect(outcome('.chip:has(.ghost)', 'color')).toEqual({
    kind: 'structural',
    reason:
      ':has(.ghost) names .ghost, which the port does not keep; :has() reads tags, ids, attributes and states',
  })
  expect(outcome('.ghost', 'color')?.kind).toBe('structural')
  expect(outcome('from', 'opacity')).toMatchObject({
    kind: 'token',
    prop: 'animation',
  })
  expect(outcome(':root', '--ink')).toMatchObject({
    kind: 'token',
    token: 'ink',
  })
  expect(report.unreadStylesheets).toEqual(['https://fonts.example/css'])
  expect(report.media).toEqual({
    'reduced-motion': '(prefers-reduced-motion: reduce)',
  })
})

test('files: a sketch per section, structural CSS, effects and the brand', () => {
  const { files, report } = run()
  expect(Object.keys(files).sort()).toEqual([
    'brand.ts',
    'document.sketch.tsx',
    'document.styles.ts',
    'effects.js',
    'head.ts',
    'hero.sketch.tsx',
    'hero.styles.ts',
    'hero.tsx',
    'menu.sketch.tsx',
    'menu.styles.ts',
    'menu.tsx',
    'page.tsx',
    'report.json',
    'report.md',
    'sheets.ts',
    'structural.css',
    'vocabulary.ts',
  ])
  // Every stylesheet the page uses, for a build that writes only those atoms.
  expect(files['sheets.ts'])
    .toBe(`import { documentStyles } from './document.styles.ts'
import { heroStyles } from './hero.styles.ts'
import { menuStyles } from './menu.styles.ts'

/** The page's stylesheets: \`buildStyles(brand, { subset: { sheets } })\` writes only what they use. */
export const sheets = [documentStyles, heroStyles, menuStyles]
`)
  const hero = files['hero.sketch.tsx']!
  expect(hero).toMatch(
    /defineSketch\(\{\n  name: 'hero',\n(  states,\n)?  media,\n  contexts,\n/,
  )
  expect(hero).toContain("'@within js': {")
  expect(hero).toContain(
    "export const contexts = {\n  js: {\n    root: '[data-js]',",
  )
  expect(hero).toContain("padding: 'clamp(1.25rem, 1rem + 1vw, 2.5rem)'")
  expect(hero).toContain("'@reduced-motion': {")
  expect(hero).toContain("'reduced-motion': '(prefers-reduced-motion: reduce)'")
  expect(files['brand.ts']).toContain(
    "  properties: {\n    colorScheme: ['light'],\n    float: ['left'],\n    translate: ['0 calc(var(--p) * -4px)'],\n  },",
  )
  expect(files['brand.ts']).toContain(
    "  values: {\n    delay: ['calc(var(--d) * 100ms)'],\n  },",
  )
  expect(files['brand.ts']).toContain("\n  variables: ['--p'],")
  expect(files['brand.ts']).toContain(
    "\n  parameters: {\n    '--d': 'number',\n  },",
  )
  expect(
    report.declarations.find((d) => d.property === '--d')?.outcome,
  ).toEqual({ kind: 'token', prop: '--d', token: '2' })
  expect(files['brand.ts']).toContain(
    "  animations: defineAnimations({\n    rise: {\n      keyframes: {\n        from: {\n          opacity: '0',\n        },\n        to: {\n          opacity: '1',\n        },\n      },\n      duration: 600,\n      easing: 'cubic-bezier(.2,.7,.1,1)',\n      fillMode: 'both',\n      reducedMotion: 'keep',\n    },\n  }),",
  )
  expect(
    report.declarations.find((d) => d.property === 'animation')?.outcome,
  ).toEqual({ kind: 'token', prop: 'animation', token: 'rise' })
  expect(
    report.declarations.find((d) => d.property === 'float')?.outcome,
  ).toEqual({ kind: 'token', prop: 'float', token: 'left' })
  expect(files['brand.ts']).toContain(
    "media: {\n    'reduced-motion': '(prefers-reduced-motion: reduce)',",
  )
  expect(files['menu.sketch.tsx']).toContain('<div {...s.Card}>')
  expect(files['menu.sketch.tsx']).toContain("'has-img': ':has(img)'")
  expect(files['structural.css']).not.toContain('.menu[data-open]')
  expect(files['menu.sketch.tsx']).toMatch(/':open': \{\s+display: 'block'/)
  // The brand declares rise, so the structural sheet does not repeat it.
  expect(files['brand.ts']).toContain('    rise: {')
  expect(files['structural.css']).not.toContain('@keyframes rise')
  expect(files['effects.js']).toContain("menu.toggleAttribute('data-open')")
  // A head script runs before first paint, so it stays in the head.
  expect(files['effects.js']).not.toContain('data-js')
  expect(files['head.ts']).toContain(
    "document.documentElement.toggleAttribute(\\'data-js\\', true)",
  )
  expect(report.scripts.unrewritten.map((u) => u.reason)).toEqual([
    'class name is not a literal: document.querySelector(pick()).classList.add(name)',
    'external script, not read',
    'inline handler onclick on <button>',
  ])
})

test('exact: no token sits any distance from its value, and the brand carries the steps', () => {
  const { files, report } = importPage({
    page: 'index.html',
    html,
    readAsset: (href) => (href === 'site.css' ? sheet : undefined),
    exact: true,
  })
  const drifted = report.declarations.filter(
    (d) => d.outcome.kind === 'token' && (d.outcome.distance ?? 0) > 0,
  )
  expect(drifted).toEqual([])
  expect(
    report.declarations.find(
      (d) => d.selector === '.btn' && d.property === 'color',
    )?.outcome,
  ).toMatchObject({ kind: 'token', prop: 'textColor' })
  expect(files['brand.ts']).toMatch(/\n  steps: \[[^\]]+\],/)
})

test('exact: the brand declares the washes the shared alpha scale lacks', () => {
  const { files } = importPage({
    page: 'wash.html',
    html: `<!doctype html><html><head><style>
:root { --ink: #1e1b19 }
.a { color: var(--ink); background-color: rgba(30, 27, 25, .12) }
.b { border: 1px solid rgba(30, 27, 25, .5) }
</style></head><body><p class="a">a</p><p class="b">b</p></body></html>`,
    readAsset: () => undefined,
    exact: true,
  })
  expect(files['brand.ts']).toContain('\n  alphas: [12],')
})

test('a gradient becomes a named brand background the sketch names', () => {
  const { files, report } = importPage({
    page: 'glow.html',
    html: `<!doctype html><html><head><style>
.glow { background: radial-gradient(closest-side, #fff, transparent) no-repeat }
.ring circle { fill: none; stroke: currentColor }
.ring { transition: opacity .3s ease, translate .5s ease .1s }
</style></head><body><section class="glow"><svg class="ring"><circle r="4"/></svg></section></body></html>`,
    readAsset: () => undefined,
  })
  expect(files['brand.ts']).toContain(
    "  backgrounds: {\n    'bg-1': 'radial-gradient(closest-side, #fff, transparent) no-repeat',\n  },",
  )
  expect(
    report.declarations.map((d) =>
      d.outcome.kind === 'token'
        ? `${d.outcome.prop}=${d.outcome.token}`
        : 'raw',
    ),
  ).toEqual([
    'bg=bg-1',
    'svgFill=none',
    'svgStroke=currentColor',
    'transition=opacity-translate',
  ])
  expect(files['brand.ts']).toContain(
    "  transitions: {\n    'opacity-translate': [\n      {\n        property: 'opacity',\n        duration: 300,\n      },\n      {\n        property: 'translate',\n        duration: 500,\n        delay: 100,\n      },\n    ],\n  },",
  )
})

test('a border other than 1px solid becomes a brand rule; a viewport height a brand size', () => {
  const { files, report } = importPage({
    page: 'rule.html',
    html: `<!doctype html><html><head><style>
.card { border: 2px solid #111; border-top: 1.5px dashed #111 }
.stage { height: 100svh }
</style></head><body><div class="card"></div><div class="stage"></div></body></html>`,
    readAsset: () => undefined,
  })
  expect(
    report.declarations.map((d) =>
      d.outcome.kind === 'token' ? d.outcome.prop : 'raw',
    ),
  ).toEqual([
    'borderWidth + borderColor',
    'borderTopWidth + borderTopColor',
    'height',
  ])
  expect(files['brand.ts']).toContain("  sizes: ['100svh'],")
  expect(files['brand.ts']).toContain(
    "  rules: {\n    px2: '2px solid',\n    'dashed-px1.5': '1.5px dashed',\n  },",
  )
})

test('a value a script drives is a brand value of its site token', () => {
  const { files, report } = importPage({
    page: 'driven.html',
    html: `<!doctype html><html><head><style>
.hero { --p: 0 }
.copy { opacity: calc(1 - var(--p) * 1.6) }
</style></head><body><section class="hero"><p class="copy">Hi</p></section></body></html>`,
    readAsset: () => undefined,
  })
  expect(
    report.declarations
      .filter((d) => d.property === 'opacity')
      .map((d) => d.outcome),
  ).toMatchObject([{ kind: 'token', prop: 'opacity' }])
  expect(files['brand.ts']).toContain(
    "  values: {\n    opacity: ['calc(1 - var(--p) * 1.6)'],\n  },",
  )
  expect(files['brand.ts']).toContain("'--p': 'number',")
})

test('a background read from a variable the page only assigns colours is a background colour', () => {
  const { files, report } = importPage({
    page: 'tinted.html',
    html: `<!doctype html><html><head><style>
:root { --blush: #e8c9bc }
.card { background: var(--bg, #fff) }
.card:hover { background-color: #eee }
.t-blush { --bg: var(--blush) }
.t-ink { --bg: #1f1c1a }
.art { background: var(--tex) }
.t-grain { --tex: url(grain.png) }
</style></head><body><section class="hero"><div class="card t-blush">a</div><div class="card t-ink">b</div><div class="art t-grain">c</div></section></body></html>`,
    readAsset: () => undefined,
  })
  const outcome = (selector: string) =>
    report.declarations.find(
      (d) => d.selector === selector && d.property === 'background',
    )!.outcome
  expect(outcome('.card')).toMatchObject({ kind: 'token', prop: 'bgColor' })
  // An image variable stays a whole background.
  expect(outcome('.art')).toMatchObject({ kind: 'token', prop: 'bg' })
  expect(files['brand.ts']).toContain("bgColor: ['var(--bg, #fff)']")
})

test('a class the markup carries and a script also toggles elsewhere is a part under that state', () => {
  const { files, report } = importPage({
    page: 'run.html',
    html: `<!doctype html><html><head><style>
.trace .run { opacity: 0 }
.tabs .prog.run { opacity: 1 }
.phone.ios { opacity: .5 }
</style></head><body><section class="feats"><svg class="trace"><path class="run" d="M0 0"/></svg>
<div class="tabs"><span class="prog"></span></div><div class="phone ios"></div></section>
<script>
document.querySelector('.prog').classList.add('run')
if (document.querySelector('.phone').classList.contains('ios')) go()
</script></body></html>`,
    readAsset: () => undefined,
  })
  expect(report.declarations.map((d) => d.outcome.kind)).toEqual([
    'token',
    'token',
    'token',
  ])
  const sketch = files['feats.sketch.tsx']!
  expect(sketch).toMatch(/':run': \{\s+opacity: '0'/)
  expect(sketch).toContain('data-run=""')
  // The script only selects .phone and asks whether it has .ios: both hooks.
  expect(sketch).toContain('data-hook="phone ios"')
  expect(files['effects.js']).toContain(
    "querySelector('[data-hook~=phone]').matches('[data-hook~=ios]')",
  )
})

test('html and body are the parts of a document sketch; * is the brand document layer', () => {
  const { files, report } = importPage({
    page: 'doc.html',
    html: `<!doctype html><html lang="en"><head><style>
:root { --ink: #111 }
* { box-sizing: border-box }
html { scroll-padding-top: 88px }
body { margin: 0; opacity: .9 }
html.menu-open { overflow: hidden }
.hero { opacity: 1 }
</style></head><body><section class="hero"></section>
<script>document.documentElement.classList.toggle('menu-open')</script></body></html>`,
    readAsset: () => undefined,
  })
  const outcome = (selector: string) =>
    report.declarations
      .filter((d) => d.selector === selector)
      .map((d) => d.outcome.kind)
  expect(outcome('*')).toEqual(['token'])
  expect(files['structural.css']).not.toContain('box-sizing')
  expect(files['brand.ts']).toContain(
    "\n  document: {\n    boxSizing: 'border-box',\n  },",
  )
  expect(outcome('body')).not.toContain('structural')
  expect(outcome('html.menu-open')).toEqual(['token'])
  const sketch = files['document.sketch.tsx']!
  expect(sketch).toMatch(/Html: \{/)
  expect(sketch).toMatch(/Body: \{/)
  expect(sketch).toMatch(/':menu-open': \{\s+overflow: 'hidden'/)
  // The studio previews the document as nested divs; the page spreads the
  // same parts onto <html> and <body>.
  expect(sketch).toContain('<div {...s.Html}')
  expect(sketch).toContain('<div {...s.Body}')
  expect(sketch).not.toContain('hero')
  // A root variable is substituted where the page reads it, not set on Html.
  expect(sketch).not.toContain('--ink')
  expect(files['hero.sketch.tsx']).not.toContain('s.Body')
})

test('a root variable a media query reassigns keeps its base value on Html', () => {
  const { files } = importPage({
    page: 'wrap.html',
    html: `<!doctype html><html><head><style>
:root { --wrap: 1280px }
@media (min-width: 1800px) { :root { --wrap: 1480px } }
.wrap { width: min(100% - 40px, var(--wrap)) }
</style></head><body><section class="wrap"></section></body></html>`,
    readAsset: () => undefined,
  })
  const sketch = files['document.sketch.tsx']!
  expect(sketch).toMatch(/Html: \{\s+'--wrap': '1280px'/)
  expect(sketch).toContain("'--wrap': '1480px'")
})

test('the focus ring is the document layer; a ring colour under a part is its --focus-ring', () => {
  const { files, report } = importPage({
    page: 'ring.html',
    html: `<!doctype html><html><head><style>
:focus-visible { outline: 2px solid #111; outline-offset: 3px }
.dark :focus-visible { outline-color: #fff }
@media (prefers-reduced-motion: reduce) { * { animation: none !important } .viz * { animation: none !important } }
@keyframes spin { to { rotate: 1turn } }
.viz i { animation: spin 1s infinite }
</style></head><body>
<section class="dark"><a href="#">a</a><div class="viz"><i></i></div></section>
</body></html>`,
    readAsset: () => undefined,
  })
  expect(report.counts.structural).toBe(0)
  expect(files['brand.ts']).toContain(
    "\n  document: {\n    focusRing: {\n      width: '2px',\n      style: 'solid',\n      color: '#111',\n      offset: '3px',\n    },\n    reducedMotion: ['animations'],\n  },",
  )
  expect(files['brand.ts']).toMatch(/'--focus-ring': \['#fff'\]/)
  expect(files['dark.sketch.tsx']).toMatch(/Root: \{\s+'--focus-ring': '#fff'/)
  // The .viz stop is the animation's own reducedMotion.
  expect(
    report.declarations.find((d) => d.selector === '.viz *')?.outcome,
  ).toEqual({ kind: 'token', prop: 'animation.reducedMotion', token: 'none' })
})

test('toned: each section is a brand stylesheet of tokens and a component spreading it', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
:root { --ink: #1e1b19; --paper: #f6f1ea }
.hero { padding: 0 28px; background: var(--paper); --d: 2 }
.hero h1 { font-size: 48px; line-height: 1.1; border: 1px solid var(--ink) }
.hero h1:hover { color: var(--ink) }
@media (min-width: 48rem) { .hero { padding: 0 64px } }
</style></head><body>
<section class="hero"><h1 class="title">Fish &amp; chips</h1></section>
</body></html>`,
    readAsset: () => undefined,
    exact: true,
  })
  expect(files['hero.styles.ts']).toBe(`import { brand } from './brand.ts'

export const heroStyles = brand.stylesheet({
  Root: {
    paddingY: 0,
    paddingX: 7,
    bgColor: 'paper',
    '--d': 2,
    '@md': {
      paddingY: 0,
      paddingX: 16,
    },
  },
  Title: {
    typeRole: 'type-1',
    borderWidth: 'thin',
    borderColor: 'ink',
    ':hover': {
      textColor: 'ink',
    },
  },
})
`)
  expect(files['hero.tsx']).toBe(`import { createElements } from '@toned/react'

import { heroStyles } from './hero.styles.ts'

const S = createElements(heroStyles)

export function Hero() {
  return (
    <S>
      <S.Root as="section" data-toned-import="">
        <S.Title as="h1">{"Fish & chips"}</S.Title>
      </S.Root>
    </S>
  )
}
`)
})

test('the page and its head: sections in body order inside main, head scripts kept for first paint', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html lang="en-GB"><head>
<meta charset="utf-8">
<title>Fish &amp; chips</title>
<meta name="description" content="Fried.">
<link rel="preconnect" href="https://fonts.example" crossorigin>
<link rel="stylesheet" href="https://fonts.example/css">
<link rel="stylesheet" href="site.css">
<link rel="preload" as="image" imagesrcset="a.webp 1x" imagesizes="100vw" media="(min-width: 641px)">
<script>document.documentElement.classList.add('js')</script>
<script type="module" src="/orb.js"></script>
<style>.hero { padding: 8px } .foot { margin: 0 }</style>
</head><body>
<nav class="nav">n</nav>
<!-- the page -->
<main id="top"><section class="hero">h</section><section class="menu">m</section></main>
<footer class="foot">f</footer>
<script>document.querySelector('.nav').classList.toggle('open')</script>
<script type="module" src="/grain.js"></script>
</body></html>`,
    readAsset: (href) =>
      href === 'site.css' ? '.menu { gap: 4px }' : undefined,
  })
  expect(files['page.tsx']).toBe(`import { Foot } from './foot.tsx'
import { Hero } from './hero.tsx'
import { Menu } from './menu.tsx'
import { Nav } from './nav.tsx'

export function Page() {
  return (
    <>
      <Nav />
      <main id="top">
        <Hero />
        <Menu />
      </main>
      <Foot />
    </>
  )
}
`)
  expect(files['head.ts'])
    .toBe(`/** The head of index.html, in document order: what the route renders in <head>. */
export const head = {
  htmlAttributes: {
    lang: 'en-GB',
  },
  bodyAttributes: {},
  title: 'Fish & chips',
  meta: [
    {
      charSet: 'utf-8',
    },
    {
      name: 'description',
      content: 'Fried.',
    },
  ],
  links: [
    {
      rel: 'preconnect',
      href: 'https://fonts.example',
      crossOrigin: '',
    },
    {
      rel: 'stylesheet',
      href: 'https://fonts.example/css',
    },
    {
      rel: 'preload',
      as: 'image',
      imageSrcSet: 'a.webp 1x',
      imageSizes: '100vw',
      media: '(min-width: 641px)',
    },
    {
      rel: 'modulepreload',
      href: '/orb.js',
    },
  ],
  scripts: [
    {
      children: 'document.documentElement.toggleAttribute(\\'data-js\\', true)',
    },
  ],
}
`)
  // A module script runs once the markup is parsed and may change it, so it
  // runs after hydration, in document order, after the inline scripts.
  expect(files['effects.js']).toContain(
    "    ['/orb.js', true],\n      ['/grain.js', true],\n",
  )
  expect(files['effects.js']).toContain(
    "document.querySelector('[data-hook~=nav]').toggleAttribute('data-open')",
  )
})

test('a class prefix: kept classes carry it in markup, structural CSS, effects and the external scripts that read them', () => {
  const { files, report } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head>
<style>
.nav { padding: 8px }
.nav > .dot { padding: 2px }
.nav .dot:nth-child(2n + 1) { padding: 4px }
.nav .made { padding: 3px }
.orb { padding: 1px }
</style>
<script type="module" src="/orb.js"></script>
</head><body>
<nav class="nav"><i class="dot"></i><b class="hint">by and now</b></nav>
<script>
// a hint, by default
document.querySelector('.nav')\nwhere().insertAdjacentHTML('beforeend', '<i class="made"></i>')
</script>
</body></html>`,
    readAsset: (href) =>
      href === '/orb.js'
        ? "el.className = 'orb'\ndocument.querySelector('.dot')\ndocument.querySelector('.made')\nconst a = '/x/orb.js'\nconst css = '.orb { inset: 0 }'\nconst hint = '.dot { inset: 0 }'\nel.className = 'made'\n"
        : undefined,
    classPrefix: 'hq-',
  })
  // A script builds .made where the import cannot follow, so it is no part:
  // the rule for it keeps .nav a class, and that class takes the prefix.
  expect(files['nav.tsx']).toContain('className="hq-nav"')
  expect(files['structural.css']).toMatch(/\.hq-nav\b[^{]*\.made\b/)
  expect(files['effects.js']).toContain("querySelector('.hq-nav')")
  // A script only selects .dot: a hook, which takes no prefix.
  expect(files['nav.tsx']).toContain('data-hook="dot"')
  // Prose in a script is not a reference: the hint is styled by tokens alone.
  expect(files['nav.tsx']).not.toMatch(/\bhint\b/)
  expect(files['effects.js']).toContain('// a hint, by default')
  // The orb is the script's own class, styled by the script and the page's CSS
  // alike: it keeps its name everywhere.
  expect(files['public/orb.js']).toBe(
    "el.className = 'orb'\ndocument.querySelector('[data-hook~=dot]')\ndocument.querySelector('.made')\nconst a = '/x/orb.js'\nconst css = '.orb { inset: 0 }'\nconst hint = '.dot { inset: 0 }'\nel.className = 'made'\n",
  )
  // A hook in text the import cannot read as a selector is listed.
  expect(report.scripts.unrewritten).toContainEqual({
    origin: '/orb.js',
    line: 6,
    reason:
      '.dot is named in text the import cannot read as a selector; the element carries it only as data-hook',
  })
  expect(files['structural.css']).not.toMatch(/\.(hq-)?dot\b/)
})

test('a class only a script selects is a hook, not a class: the element carries data-hook and the script selects that', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head>
<style>
.card { padding: 8px }
.card .go { padding: 2px }
</style>
</head><body>
<div class="card wrap"><button class="go">Go</button></div>
<script>
document.querySelector(".wrap").hidden = false
for (const go of document.querySelectorAll('.card .go:not(.wrap)')) go.focus()
</script>
</body></html>`,
    classPrefix: 'hq-',
    readAsset: () => undefined,
  })
  const markup = Object.entries(files)
    .filter(([name]) => name.endsWith('.tsx'))
    .map(([, text]) => text)
    .join('\n')
  expect(markup).toContain('data-hook="card wrap"')
  expect(markup).toContain('data-hook="go"')
  expect(markup).not.toMatch(/className="[^"]*hq-/)
  expect(files['effects.js']).toContain(
    'document.querySelector("[data-hook~=wrap]").hidden = false',
  )
  expect(files['effects.js']).toContain(
    "document.querySelectorAll('[data-hook~=card] [data-hook~=go]:not([data-hook~=wrap])')",
  )
  expect(files['structural.css'] ?? '').not.toMatch(/\.(card|go|wrap)\b/)
})

test('a long section is a component of components, each within the line budget', () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => `<p class="row">r${i}</p>`).join('\n')
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>.row { padding: 2px } .col { padding: 4px }</style></head><body>
<section class="long"><div class="col">${rows(60)}</div><div class="col">${rows(60)}</div><aside class="col">${rows(60)}</aside></section>
</body></html>`,
    readAsset: () => undefined,
  })
  const source = files['long.tsx']!
  const functions = source.split(/\n(?=(?:export )?function )/).slice(1)
  expect(functions.length).toBeGreaterThan(1)
  expect(functions[0]).toMatch(/^export function Long\(\)/)
  for (const body of functions)
    expect(body.trimEnd().split('\n').length).toBeLessThanOrEqual(110)
  for (const body of functions.slice(1)) {
    const name = /^function (\w+)\(\)/.exec(body)![1]!
    expect(source).toContain(`<${name} />`)
  }
  expect(source.match(/<S\.Row as="p"/g)!.length).toBe(180)
})

test("an inline script's dynamic import of a served file stays a runtime load; the file is read and rewritten", () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>.tab { padding: 8px } .tab.on { padding: 4px }</style></head><body>
<nav><a class="tab">a</a></nav><script>import('/viewer.js').then((v) => v.mount())</script></body></html>`,
    readAsset: (href) =>
      href === '/viewer.js'
        ? "document.querySelector('.tab').classList.add('on')\n"
        : undefined,
  })
  expect(files['effects.js']).toContain(
    "import(/* @vite-ignore */ new URL('/viewer.js', location.href).href).then((v) => v.mount())",
  )
  expect(files['public/viewer.js']).toBe(
    "document.querySelector('[data-hook~=tab]').toggleAttribute('data-on', true)\n",
  )
})

test('effects run once per rendered page: a second mount of the same markup skips them', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>.a { padding: 2px }</style></head><body>
<section class="a"><p>x</p></section><script>globalThis.runs.push(1)</script></body></html>`,
    readAsset: () => undefined,
  })
  const source = files['effects.js']!.replace(
    'export function runEffects',
    'function runEffects',
  )
  const runs: number[] = []
  let rendered: object = {}
  const runEffects = new Function(
    'document',
    'globalThis',
    `${source}\nreturn runEffects`,
  )(
    {
      querySelector: (selector: string) =>
        selector === '[data-toned-import]' ? rendered : null,
    },
    { runs },
  ) as () => void
  runEffects()
  runEffects()
  expect(runs).toEqual([1])
  rendered = {}
  runEffects()
  expect(runs).toEqual([1, 1])
})

test('the line budget counts tags as the formatter prints them, one attribute per line', () => {
  const src = (i: number) =>
    `/assets/product/ring/ring-dark-silver-${i}-1600.webp`
  const imgs = (n: number) =>
    Array.from(
      { length: n },
      (_, i) =>
        `<img class="pic" src="${src(i)}" srcset="${src(i)} 800w, ${src(i)} 1600w" sizes="(min-width: 1280px) 1280px, 100vw" alt="Ring ${i}" loading="lazy">`,
    ).join('\n')
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>.pic { padding: 2px } .col { padding: 4px }</style></head><body>
<section class="long"><div class="col">${imgs(20)}</div><div class="col">${imgs(20)}</div><aside class="col">${imgs(20)}</aside></section>
</body></html>`,
    readAsset: () => undefined,
  })
  const printed = execFileSync(
    fileURLToPath(new URL('../../../node_modules/.bin/oxfmt', import.meta.url)),
    ['--stdin-filepath=long.tsx'],
    { input: files['long.tsx']!, encoding: 'utf8' },
  )
  const functions = printed.split(/\n(?=(?:export )?function )/).slice(1)
  expect(functions.length).toBeGreaterThan(1)
  for (const body of functions)
    expect(body.trimEnd().split('\n').length).toBeLessThanOrEqual(150)
  expect(printed.match(/as="img"/g)!.length).toBe(60)
})

test('a read external script is rewritten like an inline one and served from public/', () => {
  const { files, report } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head>
<style>.tab { padding: 8px } .tab.on { padding: 4px }</style>
<script type="module" src="/tabs.js"></script>
<script src="/missing.js"></script>
</head><body><nav><a class="tab">a</a><a class="tab on">b</a></nav></body></html>`,
    readAsset: (href) =>
      href === '/tabs.js'
        ? "for (const t of document.querySelectorAll('.tab'))\n  t.onclick = () => {\n    document.querySelector('.tab.on').classList.remove('on')\n    t.classList.add('on')\n  }\n"
        : undefined,
  })
  expect(files['public/tabs.js']).toBe(
    "for (const t of document.querySelectorAll('[data-hook~=tab]'))\n  t.onclick = () => {\n    document.querySelector('[data-hook~=tab][data-on]').toggleAttribute('data-on', false)\n    t.toggleAttribute('data-on', true)\n  }\n",
  )
  expect(report.scripts.unrewritten).toEqual([
    { origin: '/missing.js', line: 0, reason: 'external script, not read' },
  ])
})

test("a script's relative imports are read and rewritten as well", () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head>
<style>.art { padding: 8px } .art.nogl { padding: 4px }</style>
<script type="module" src="/fx/main.js"></script>
</head><body><div class="art">a</div></body></html>`,
    readAsset: (href) =>
      ({
        '/fx/main.js':
          "import { mount } from './lib/mount.js'\nimport 'https://cdn.example/x.js'\nmount()\n",
        '/fx/lib/mount.js':
          "import './fallback.js'\nexport const mount = () => document.querySelector('.art').classList.add('nogl')\n",
        '/fx/lib/fallback.js':
          "document.querySelector('.art.nogl')?.remove()\n",
      })[href],
  })
  expect(files['public/fx/main.js']).toBeUndefined()
  expect(files['public/fx/lib/mount.js']).toBe(
    "import './fallback.js'\nexport const mount = () => document.querySelector('[data-hook~=art]').toggleAttribute('data-nogl', true)\n",
  )
  expect(files['public/fx/lib/fallback.js']).toBe(
    "document.querySelector('[data-hook~=art][data-nogl]')?.remove()\n",
  )
})

test('a longhand on an element joins the animation the element plays, not its ::before', () => {
  const { report } = importPage({
    page: 'list.html',
    html: `<!doctype html><html><head><style>
@keyframes on { to { opacity: 1 } }
@keyframes dot { to { scale: 1 } }
.li { animation: on 1s backwards }
.li::before { content: ''; animation: dot 1s backwards }
.li:last-child { animation-fill-mode: forwards }
</style></head><body>
<ul class="list"><li class="li">a</li><li class="li">b</li></ul>
</body></html>`,
    readAsset: () => undefined,
  })
  expect(
    report.declarations.find((d) => d.selector === '.li:last-child')?.outcome,
  ).toEqual({ kind: 'token', prop: 'animation', token: 'on-2' })
})

test("an element's type role is the type every rule it matches sets, not the last rule's", () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
h1 { font-size: 50px; line-height: .94; letter-spacing: -.048em }
.hero h1 { font-size: 48px }
.note { font-size: 48px }
</style></head><body>
<section class="hero"><h1>Title</h1><p class="note">n</p></section>
</body></html>`,
    readAsset: () => undefined,
    exact: true,
  })
  const brand = files['brand.ts']!
  const roles = [...brand.matchAll(/'(type-\d+)': \{([^}]*)\}/g)].map(
    ([, name, body]) => [name, body!.replace(/\s+/g, ' ').trim()],
  )
  const styles = files['hero.styles.ts']!
  const roleOf = (part: string) =>
    new RegExp(`${part}: \\{\\s*typeRole: '(type-\\d+)'`).exec(styles)?.[1]
  const h1 = roles.find(([name]) => name === roleOf('H1'))?.[1]
  expect(h1).toBe(
    "fontSize: '48px', lineHeight: '.94', letterSpacing: '-.048em',",
  )
  const note = roles.find(([name]) => name === roleOf('Note'))?.[1]
  expect(note).toBe("fontSize: '48px',")
})

test('a part providing two contexts carries both: hover and a held checked input', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.opt .box { background: #FBFAF8 }
.opt:hover .box { background: #F0EEEA }
.opt input:checked + .box { background: #fff }
</style></head><body>
<section class="buy"><label class="opt"><input type="radio" name="d"><span class="box">A</span></label></section>
</body></html>`,
    readAsset: () => undefined,
    exact: true,
  })
  expect(files['buy.styles.ts']).toMatch(/\$context: \['opt', 'holds-input'\]/)
  expect(files['buy.sketch.tsx']).toMatch(/\$context: \['opt', 'holds-input'\]/)
})

test('a font shorthand over a button reset keeps its weight: the role carries no font: inherit', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
button { font: inherit; color: inherit }
.stage .go { font: 500 14.5px/1 Inter, sans-serif }
</style></head><body>
<section class="hero"><div class="stage"><button class="go">Go</button></div></section>
</body></html>`,
    readAsset: () => undefined,
    exact: true,
  })
  expect(files['brand.ts']).not.toMatch(/font: 'inherit'/)
  expect(files['hero.styles.ts']).toMatch(/weight: 'medium'/)
})

test("a width after a border on one element is the border's rule at that width, style kept", () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.sizers i { border: 4px dashed #D8CFC2 }
.ring .sizers i { border-width: 3px }
</style></head><body>
<section class="hero"><div class="ring"><div class="sizers"><i></i></div></div></section>
</body></html>`,
    readAsset: () => undefined,
    exact: true,
  })
  expect(files['brand.ts']).toMatch(/'dashed-px3': '3px dashed'/)
  expect(files['hero.styles.ts']).toMatch(/borderWidth: 'dashed-px3'/)
})

test('a state on an ancestor tag is a context that ancestor provides', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.list button { padding: 14px }
.list button i { background: #fff }
.list button[aria-pressed="true"] { background: #eee }
.list button[aria-pressed="true"] i { background: #b4573f }
</style></head><body>
<section class="hero"><ul class="list">
<li><button type="button" aria-pressed="true"><i>1</i></button></li>
<li><button type="button" aria-pressed="false"><i>2</i></button></li>
</ul></section>
</body></html>`,
    readAsset: () => undefined,
    exact: true,
  })
  const styles = files['hero.styles.ts']!
  const within = /'@within ([\w-]+):pressed'/.exec(styles)?.[1]
  expect(within).toBeTruthy()
  expect(styles).toMatch(new RegExp(`\\$context: '${within}'`))
})

test('an inline element keeps the space at its edge: "$11.99<small> a month</small>" reads "$11.99 a month"', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>.big { font-size: 64px } .note { padding: 4px }</style></head><body>
<section class="note"><p class="big">$11.99<small> a month</small></p><p><b>Bold </b>text <span> spaced </span>end</p>
<div>
  <span>first</span>
</div></section></body></html>`,
    readAsset: () => undefined,
  })
  const sketch = Object.entries(files).find(
    ([name]) =>
      name.endsWith('.sketch.tsx') && files[name]!.includes('a month'),
  )![1]
  expect(sketch).toMatch(/<small[^>]*>\{" a month"\}<\/small>/)
  expect(sketch).toMatch(/<b[^>]*>\{"Bold "\}<\/b>/)
  expect(sketch).toMatch(/<span[^>]*>\{" spaced "\}<\/span>/)
  expect(sketch).toMatch(/<span[^>]*>first<\/span>/)
})

test('a rule that matches nothing and that no script builds is left out of the sheet and listed in the report', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.hero { padding: 8px }
.hero > * { position: relative }
.hotspot { position: absolute; left: var(--tx) }
.ptag:hover .card { opacity: 1 }
</style></head><body>
<section class="hero"><p>x</p></section>
</body></html>`,
    readAsset: () => undefined,
  })
  const css = files['structural.css']!
  expect(css).not.toMatch(/hotspot|ptag/)
  expect(files['report.json']).toMatch(/no script builds it: unused/)
})

test('an element a script builds only to hand to a constructor, as a texture source, reaches no rule', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.hero { padding: 8px }
.float > :nth-child(1) { transition-delay: 1.3s }
</style></head><body>
<section class="hero"><p>x</p></section>
<script>
function shadow(THREE) {
  const c = document.createElement('canvas')
  c.width = 256
  const t = new THREE.CanvasTexture(c)
  return t
}
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  expect(files['structural.css']!).not.toMatch(/float/)
})

test('an element a script builds gets a contextual rule whose subject is any element', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.stage { position: relative }
.stage > * { position: absolute; inset: 0 }
.stage .layer { opacity: 0 }
</style></head><body>
<section class="hero"><div class="stage"><img class="still" src="a.png" alt=""></div></section>
<script>
const el = new Image()
el.className = 'layer'
document.querySelector('.stage').append(el)
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  // The built image is a part, and the rule for any child of the stage is its own.
  expect(files['built.styles.ts']).toMatch(
    /Layer: \{[^}]*position: 'absolute',[^}]*inset: '0',[^}]*opacity: '0',/,
  )
  expect(files['structural.css']).not.toMatch(/toned-built|\.stage/)
  expect(files['effects.js']).toContain(
    "el.className = '' + tonedBuilt('layer') + ''",
  )
})

test('an element a script builds gets every rule its subject matches, below the parts, with root values substituted', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
:root { --ink: #1e1b19; --render: #efebe5 }
img { display: block; max-width: 100% }
button { color: inherit; cursor: pointer }
.stage img { position: absolute; inset: 0 }
.stage .layer { background: var(--render); opacity: 0 }
.thumbs button { box-shadow: 0 0 0 2px var(--ink); animation: pop .4s both }
@keyframes pop { from { opacity: 0; scale: .6 } }
.thumbs .play { width: 28px }
.hero { padding: 8px }
</style></head><body>
<section class="hero"><div class="stage"><img class="still" src="a.png" alt=""></div>
<div class="thumbs" id="thumbs"><button type="button">x</button></div></section>
<script>
const el = new Image()
el.className = 'layer'
document.querySelector('.stage').append(el)
document.querySelector('#thumbs').innerHTML = '<button type="button"><span class="play"></span></button>'
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  const css = files['structural.css']!
  const layer = /@layer toned-built \{([\s\S]*)\n\}/.exec(css)?.[1] ?? ''
  // A built element is a part, every rule its copies match in it; one
  // without a class too, the reset and the contextual rule with it.
  const built = files['built.styles.ts']!
  expect(built).toMatch(
    /Button: \{\s*textColor: 'inherit',\s*cursor: 'pointer',\s*elevation: 'shadow-1',\s*animation: 'pop',/,
  )
  expect(files['effects.js']).toContain(
    `'<button class="' + tonedBuilt('<button>') + '" type="button">`,
  )
  expect(built).toMatch(
    /Layer: \{[^}]*display: 'block',[^}]*maxWidth: '100%',[^}]*position: 'absolute',[^}]*opacity: '0',/,
  )
  expect(built).toMatch(/Play: \{[^}]*width: 7,/)
  // Root variables are substituted, as everywhere else the page reads them.
  expect(css).not.toMatch(/var\(--(ink|render)\)/)
  expect(layer).toBe('')
  // A rule whose subject no script builds stays in its part only.
  expect(css).not.toMatch(/\.hero/)
  // Nothing a script builds is styled outside the layer.
  expect(css.replace(/@layer toned-built \{[\s\S]*\n\}/, '')).not.toMatch(
    /\.layer|\.play|\bimg\b|\bbutton\b/,
  )
  // The class the copy reads stays on the markup; the parts need none.
  const hero = files['hero.tsx']!
  expect(hero).not.toMatch(/className="[^"]*stage/)
  expect(hero).toMatch(/\bthumbs\b/)
})

test('a variable a script writes into the markup it builds stays a var() read with its fallback', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.scope { position: relative }
.scope .ann::before { content: ''; height: var(--lead, 18px) }
</style></head><body>
<section class="hero"><div class="scope" id="scope"></div></section>
<script>
const x = 40
document.querySelector('#scope').innerHTML = \`<span class="ann" style="left:\${x}%;--lead:14px"></span>\`
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  const built = files['built.styles.ts']!
  expect(built).toMatch(/height: 'var\(--lead, 18px\)'/)
  expect(built).not.toMatch(/height: '18px'/)
})

test('a variable a part declares and a script also writes is a parameter of the declared values', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.who { --d: .55s; transition: opacity var(--d) }
</style></head><body>
<section class="hero"><p class="who" id="who">x</p></section>
<script>
document.querySelector('#who').style.setProperty('--d', '1.2s')
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  expect(files['brand.ts']).toContain("'--d': ['.55s'],")
})

test('a rule whose subject a script builds only in another place gets no copy in the built layer', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
img { display: block }
.card img { border-radius: 8px }
.menu button { color: #c00 }
.thumbs button { width: 40px }
.stage .layer { opacity: 0 }
.thumbs .play i { width: 4px }
.opts .opt input { appearance: none }
</style></head><body>
<section class="hero"><div class="card"><img src="c.png" alt=""></div>
<nav class="menu"><button type="button">m</button></nav>
<div class="stage" id="stage"><img class="still" src="a.png" alt=""></div>
<div class="thumbs" id="thumbs"><button type="button">x</button></div>
<div class="opts"><div id="finishes"></div></div></section>
<script>
const $ = (s, r = document) => r.querySelector(s)
const items = ['a', 'b']
const box = $('#stage'),
  thumbs = $('#thumbs')
const el = new Image()
el.className = 'layer'
box.appendChild(el)
thumbs.innerHTML = items
  .map(it => \`<button type="button"><img src="\${it}" alt="">\${it === 'b' ? '<span class="play"><i></i></span>' : ''}</button>\`)
  .join('')
$('#finishes').innerHTML = \`<label class="opt"><input type="radio" name="f"></label>\`
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  const css = files['structural.css']!
  const layer = /@layer toned-built \{([\s\S]*)\n\}/.exec(css)?.[1] ?? ''
  // The img a constructor makes gets a constant class, so it is the Layer
  // part and the markup img is the <img> part: every built element is a
  // part, the img rule lands in both and nothing is left in the built layer.
  expect(layer).toBe('')
  const built = files['built.styles.ts']!
  expect(built).toMatch(/Img: \{\s*display: 'block',/)
  expect(built).toMatch(/Layer: \{\s*display: 'block',\s*opacity: '0',/)
  expect(built).toMatch(/Button: \{\s*width: 10,/)
  expect(built).toMatch(/I: \{\s*width: 1,/)
  expect(built).toMatch(/Input: \{\s*appearance: 'none',/)
  // A class no rule reads is no part; the script writes it as it did.
  expect(built).not.toMatch(/Play|Opt/)
  const effects = files['effects.js']!
  expect(effects).toContain(
    `'<span class="play"><i class="' + tonedBuilt('<i>') + '"></i></span>'`,
  )
  expect(effects).toContain(
    '<input class="${tonedBuilt(\'<input>\')}" type="radio" name="f">',
  )
  // No built img sits in a card and no built button in the menu: those rules stay in their parts.
  expect(css).not.toMatch(/\.card|\.menu/)
})

test('markup a script hands to code the importer cannot follow may go anywhere', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.menu button { color: #c00 }
</style></head><body>
<section class="hero"><nav class="menu"><button type="button">m</button></nav></section>
<script>
const fill = (into, html) => { into.innerHTML = html }
fill(document.querySelector('.menu'), '<button type="button">n</button>')
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  const layer =
    /@layer toned-built \{([\s\S]*)\n\}/.exec(files['structural.css']!)?.[1] ??
    ''
  expect(layer).toMatch(/\.menu:where\([^{]*\) button \{[^}]*color: #c00;/)
})

const frames = (css: string, script = '') =>
  importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.strip img { display: block; animation-delay: calc(var(--k) * 100ms) }
${css}
</style></head><body>
<section class="strip"><img src="a.png" alt="" style="--k:0"><img src="b.png" alt="" style="--k:1"><img src="c.png" alt="" style="--k:2"></section>
<script>${script}</script>
</body></html>`,
    readAsset: () => undefined,
  }).files

test('elements that differ only by a custom property their style attribute sets share one part; the value is a variant', () => {
  const files = frames('')
  const styles = files['strip.styles.ts']!
  expect(styles).toMatch(/^ {2}Img: \{/m)
  expect(styles).not.toMatch(/Img2/)
  expect(styles).toContain("import type { Variants } from '@toned/core'")
  expect(styles).toContain(
    ".variants(\n  ($: Variants<{ k: '0' | '1' | '2' }>) => ({",
  )
  expect(styles).toContain(
    "[$.k('1')]: {\n      Img: {\n        '--k': 1,\n      },\n    },",
  )
  expect(styles).toContain("{ defaults: { k: '0' } }")
  expect(files['strip.tsx']).toContain(
    '<S k="1">\n          <S.Img as="img" src="b.png" alt="" />\n        </S>',
  )
})

test('a part that reads a state its section provides keeps a part per value: a nested provider would not share that state', () => {
  const files = frames(
    '.strip.on img { opacity: 1 }',
    "document.querySelector('.strip').classList.add('on')",
  )
  const styles = files['strip.styles.ts']!
  expect(styles).not.toContain('.variants(')
  expect(styles).toMatch(/Img3/)
})

test('an element a script builds is a part of the page built sheet: the ancestor that sets one copy apart provides a context, and the script writes the class the server publishes', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.bars { display: grid; gap: 8px }
.bar .track { position: relative; height: 6px }
.bar .fill { position: absolute; height: 100%; background: #333333 }
.bar.us .fill { background: #cc0000 }
</style></head><body>
<section class="hero"><div class="bars"><div class="bar us"><div class="track"></div></div><div class="bar"><div class="track"></div></div></div></section>
<script>
document.querySelectorAll('.track').forEach((t) => { t.innerHTML = '<span class="fill"></span>' })
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  // Nothing is left for a global class to carry.
  expect(files['structural.css']).not.toMatch(/\.fill|\.bar|\.us|toned-built/)
  expect(files['hero.tsx']).not.toMatch(/className=/)
  // The built element is a part; the copy under .us reads a context its track provides.
  const built = files['built.styles.ts']!
  expect(built).toMatch(/Fill: \{/)
  expect(built).toMatch(/'@within built-fill=v1': \{/)
  expect(files['hero.styles.ts']).toMatch(/\$context: 'built-fill=v1'/)
  expect(files['brand.ts']).toMatch(/'built-fill': \{[^}]*values: \['v1'\]/)
  // The server publishes the part's class, and the page renders it.
  expect(files['built.tsx']).toMatch(
    /<BuiltParts sheet=\{builtStyles\} parts=\{\{ fill: 'Fill' \}\} \/>/,
  )
  expect(files['page.tsx']).toMatch(/<Built \/>/)
  expect(files['sheets.ts']).toMatch(/built/)
  // The script writes that class.
  const effects = files['effects.js']!
  expect(effects).not.toMatch(/class="fill"/)
  expect(effects).toMatch(/class="' \+ tonedBuilt\('fill'\) \+ '"/)
  expect(effects).toMatch(/data-toned-built/)
})

test('an element a script builds without a class is a part too: the script writes the class the server publishes into its tag', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.calls { display: grid; gap: 8px }
.calls li { position: relative; padding-left: 18px }
.calls li small { color: #777777 }
</style></head><body>
<section class="hero"><ul class="calls"></ul></section>
<script>
const calls = document.querySelector('.calls')
calls.innerHTML = ['a', 'b'].map((t) => '<li>' + t + ' <small>now</small></li>').join('')
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  // Nothing is left for a global class or a tag rule to carry.
  expect(files['structural.css'] ?? '').not.toMatch(/\.calls|toned-built/)
  const built = files['built.styles.ts']!
  expect(built).toMatch(/Li: \{\s*position: 'relative',\s*paddingLeft/)
  expect(built).toMatch(/Small: \{\s*textColor/)
  const effects = files['effects.js']!
  expect(effects).toMatch(/'<li class="' \+ tonedBuilt\('<li>'\) \+ '">'/)
  expect(effects).toMatch(
    /<small class="' \+ tonedBuilt\('<small>'\) \+ '">now<\/small>/,
  )
})

test('a tag a script also builds where the import cannot follow, or by createElement, keeps its rule in the built layer: a class written into every such tag would reach elements the rule does not', () => {
  for (const extra of [
    "window.later = '<li>loose</li>'",
    "calls.append(document.createElement('li'))",
  ]) {
    const { files } = importPage({
      page: 'index.html',
      html: `<!doctype html><html><head><style>
.calls li { position: relative; padding-left: 18px }
</style></head><body>
<section class="hero"><ul class="calls"></ul></section>
<script>
const calls = document.querySelector('.calls')
calls.innerHTML = '<li>a</li>'
${extra}
</script>
</body></html>`,
      readAsset: () => undefined,
    })
    expect(files['structural.css']).toMatch(/\.calls[^{]* li \{/)
    expect(files['effects.js']).not.toMatch(/tonedBuilt\('<li>'\)/)
  }
})

test('an element a constructor or createElement makes and the script then gives a constant class is no classless tag: the tag the markup builds stays a part', () => {
  for (const make of ['new Image()', "document.createElement('img')"]) {
    const { files } = importPage({
      page: 'index.html',
      html: `<!doctype html><html><head><style>
.thumbs img { width: 100%; object-fit: cover }
.vis .shot { max-width: 86% }
</style></head><body>
<section class="hero"><div class="thumbs" id="thumbs"></div><div class="vis" id="vis"></div></section>
<script>
document.querySelector('#thumbs').innerHTML = '<button type="button"><img src="a.webp" alt=""></button>'
const ni = ${make}
ni.className = 'shot'
document.querySelector('#vis').appendChild(ni)
</script>
</body></html>`,
      readAsset: () => undefined,
    })
    expect(files['structural.css'] ?? '').not.toMatch(/\.thumbs|toned-built/)
    expect(files['effects.js']).toMatch(
      /<img class="' \+ tonedBuilt\('<img>'\) \+ '"/,
    )
  }
})

test('an image a script only preloads never reaches the page: the tag the markup builds stays a part', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.thumbs img { width: 100%; object-fit: cover }
</style></head><body>
<section class="hero"><div class="thumbs" id="thumbs"></div></section>
<script>
const frames = []
document.querySelector('#thumbs').innerHTML = '<button type="button"><img src="a.webp" alt=""></button>'
const pre = new Image(); pre.src = 'b.webp'
pre.decode().then(() => {})
const im = document.createElement('img'); im.decoding = 'async'
im.onload = () => { frames[0] = im }
im.src = 'c.webp'
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  expect(files['structural.css'] ?? '').not.toMatch(/\.thumbs|toned-built/)
  expect(files['effects.js']).toMatch(
    /<img class="' \+ tonedBuilt\('<img>'\) \+ '"/,
  )
})

test('a built element a script then gives a state class is the part of its other classes, with the state as an attribute', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.stagebox { position: relative }
.stagebox > * { position: absolute; inset: 0 }
.stagebox .layer { opacity: 0; transition: opacity .5s }
.stagebox .layer.on { opacity: 1 }
</style></head><body>
<section class="hero"><div class="stagebox" id="stagebox"><img class="still" src="a.webp" alt=""></div></section>
<script>
const box = document.querySelector('#stagebox')
const el = document.createElement('img')
el.className = 'layer'
box.appendChild(el)
requestAnimationFrame(() => el.classList.add('on'))
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  const css = files['structural.css'] ?? ''
  expect(css).not.toMatch(/toned-built|\.stagebox|\.layer/)
  expect(files['built.styles.ts']).toMatch(/Layer: \{[^]*opacity: '0',/)
  const effects = files['effects.js']!
  expect(effects).toContain("el.className = '' + tonedBuilt('layer') + ''")
  expect(effects).toContain("el.toggleAttribute('data-on', true)")
  expect(files['built.styles.ts']).toMatch(/':on': \{\s*opacity: '1',/)
})

test('copies of a built part that match one rule through different selectors of its list read it alike', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
img, video { display: block; max-width: 100% }
.stage .layer { opacity: 0 }
</style></head><body>
<section class="hero"><div class="stage" id="stage"><img class="still" src="a.webp" alt=""></div></section>
<script>
const box = document.querySelector('#stage')
const show = (video) => {
  const el = video ? document.createElement('video') : new Image()
  el.className = 'layer'
  box.appendChild(el)
}
show(true)
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  expect(files['structural.css'] ?? '').not.toMatch(/toned-built|\.layer/)
  expect(files['built.styles.ts']).toMatch(
    /Layer: \{\s*display: 'block',\s*maxWidth: '100%',\s*opacity: '0',\s*\}/,
  )
})

test('an element the browser never renders, built where the import cannot follow, takes no rule that does not set display', () => {
  const page = (rule: string) =>
    importPage({
      page: 'index.html',
      html: `<!doctype html><html><head><style>
.stage { position: relative }
.stage > * { position: absolute; inset: 0${rule} }
</style>
<script>(function(){var l=document.createElement('link');l.rel='preload';l.as='image';l.href='a.webp';document.head.appendChild(l)})()</script>
</head><body>
<section class="hero"><div class="stage"><img class="still" src="a.webp" alt=""></div>
<video class="film" muted></video></section>
<script>
const setSrc = (v, base) => { v.innerHTML = \`<source src="\${base}.webm" type="video/webm"><track kind="captions" src="\${base}.vtt">\` }
setSrc(document.querySelector('.film'), 'f')
</script>
</body></html>`,
      readAsset: () => undefined,
    }).files
  const quiet = page('')
  expect(quiet['structural.css'] ?? '').not.toMatch(/toned-built|\.stage/)
  // A rule that sets display could show what the browser hides: it stays.
  const shown = page('; display: block')
  expect(shown['structural.css']).toMatch(/@layer toned-built \{[^]*\.stage/)
})

test('a tag whose attributes an expression writes is still a part, unless an expression may write its class', () => {
  const page = (attrs: string) =>
    importPage({
      page: 'index.html',
      html: `<!doctype html><html><head><style>
.opts input { appearance: none }
</style></head><body>
<section class="hero"><div class="opts"></div></section>
<script>
const on = true, id = 'a', cls = 'x'
document.querySelector('.opts').innerHTML = \`<input type="radio" ${attrs}>\`
</script>
</body></html>`,
      readAsset: () => undefined,
    }).files
  const valued = page("value=\"${id}\"${on ? ' checked' : ''}")
  expect(valued['built.styles.ts']).toMatch(/Input: \{/)
  expect(valued['effects.js']).toContain(
    '<input class="${tonedBuilt(\'<input>\')}" type="radio" value="${id}"',
  )
  const classed = page("${on ? ' class=\"' + cls + '\"' : ''}")
  expect(classed['structural.css']).toMatch(/\.opts[^{]* input \{/)
})

test('a built element whose class a script selects is a part, and carries the name as a hook the script selects instead', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.scope { position: relative }
.scope .ann { position: absolute; opacity: 0 }
.scope .ann[data-on] { opacity: 1 }
.opt .box { width: 10px }
</style></head><body>
<section class="hero"><div class="scope" id="scope"></div>
<label class="opt"><span class="box"></span></label><div id="opts"></div></section>
<script>
const s = document.querySelector('#scope')
s.innerHTML = '<span class="ann">a</span>'
requestAnimationFrame(() => s.querySelectorAll('.ann').forEach((a) => a.toggleAttribute('data-on', true)))
document.querySelector('#opts').innerHTML = '<label class="opt"><span class="box"></span></label>'
console.log(document.querySelectorAll('.box').length)
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  expect(files['structural.css'] ?? '').not.toMatch(/\.ann|\.box|toned-built/)
  const built = files['built.styles.ts']!
  expect(built).toMatch(/Ann: \{/)
  expect(built).toMatch(/Box: \{/)
  const effects = files['effects.js']!
  expect(effects).toContain(
    `'<span class="' + tonedBuilt('ann') + '" data-hook="ann">a</span>'`,
  )
  expect(effects).toContain(`querySelectorAll('[data-hook~=ann]')`)
  expect(effects).toContain(
    `<span class="' + tonedBuilt('box') + '" data-hook="box"></span>`,
  )
  expect(effects).toContain(`querySelectorAll('[data-hook~=box]')`)
  // The page's own box carries the same hook, and no class.
  const hero = files['hero.tsx']!
  expect(hero).toMatch(/data-hook="box"/)
  expect(hero).not.toMatch(/className="[^"]*box/)
})

test('the built-class reader ends its statement, so a script that opens with a parenthesis still runs', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.x .fill { padding: 4px }
</style></head><body>
<section class="hero"><ul class="x" id="x"><li>a</li></ul></section>
<script>
(() => { document.querySelector('#x').innerHTML = '<li class="fill">a</li>' })()
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  const effects = files['effects.js']!
  expect(effects).toContain("?? '')();\n")
  const written: string[] = []
  const target = {
    set innerHTML(html: string) {
      written.push(html)
    },
  }
  const document = {
    querySelector: () => target,
    querySelectorAll: () => [
      { textContent: JSON.stringify({ fill: 'tnd-fill' }) },
    ],
  }
  new Function(
    'document',
    `${effects.replace(/^export /gm, '')}\nrunEffects()`,
  )(document)
  expect(written).toEqual(['<li class="tnd-fill">a</li>'])
})

test('a built element whose class a script both sets and selects is a part, and keeps the name beside the part class', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.feat { padding: 8px }
.feat > * { position: relative; z-index: 1 }
</style></head><body>
<section class="hero"><div class="feat" id="feat"><p>a</p></div></section>
<script>
const g = document.createElement('span')
g.className = 'grain'
const feat = document.querySelector('#feat')
if (!feat.querySelector('.grain')) feat.append(g)
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  expect(files['built.styles.ts']).toMatch(
    /Grain: \{[^}]*position: 'relative',[^}]*zIndex: '1',/,
  )
  expect(files['structural.css'] ?? '').not.toMatch(/toned-built|\.feat/)
  expect(files['effects.js']).toContain(
    "g.className = 'grain ' + tonedBuilt('grain') + ''",
  )
  expect(files['effects.js']).toContain("feat.querySelector('.grain')")
})

test('a class prefix leaves a name a script sets and styles itself as it is in that script, though the markup carries the same name', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.opts .box { padding: 2px }
</style>
<script type="module" src="/grain.js"></script>
</head><body>
<section class="hero"><div class="opts"><span class="box"></span></div></section>
<script>
if (document.querySelector('.box').classList.contains('box')) document.body.dataset.ok = ''
</script>
</body></html>`,
    readAsset: (href) =>
      href === '/grain.js'
        ? "const css = '.grain.box { inset: 0 }'\nconst g = document.createElement('span')\ng.className = 'grain box'\nif (!document.querySelector(':scope > .grain.box')) document.body.append(g)\n"
        : undefined,
    classPrefix: 'hq-',
  })
  // The page script only selects .box: a hook, which the prefix leaves.
  expect(files['hero.tsx']).toMatch(/data-hook="box"/)
  expect(files['effects.js']).toContain(
    "querySelector('[data-hook~=box]').matches('[data-hook~=box]')",
  )
  const grain = files['public/grain.js'] ?? ''
  expect(grain).not.toContain('hq-box')
})

test('a class a script only asks an element whether it has is a hook, and the script matches it', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.duo[data-front="ios"] .ios { z-index: 2 }
.duo[data-front="and"] .and { z-index: 2 }
</style></head><body>
<section class="hero"><div class="duo" data-front="ios"><figure class="ph ios"></figure><figure class="ph and"></figure></div></section>
<script>
const duo = document.querySelector('.duo')
duo.querySelectorAll('.ph').forEach(p => p.addEventListener('click', () => { duo.dataset.front = p.classList.contains('ios') ? 'ios' : 'and' }))
</script>
</body></html>`,
    readAsset: () => undefined,
    classPrefix: 'hq-',
  })
  expect(files['effects.js']).toContain(
    "p.matches('[data-hook~=ios]') ? 'ios' : 'and'",
  )
  expect(files['hero.tsx']).not.toMatch(/hq-ios/)
  expect(files['hero.tsx']).toMatch(/data-hook="[^"]*\bios\b/)
})

test('a class prefix leaves a string a script stores as data as it is, though it spells a class', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.duo[data-front="ios"] .ios { z-index: 2 }
.duo[data-front="and"] .and { z-index: 2 }
</style></head><body>
<section class="hero"><div class="duo" data-front="ios"><figure class="ph ios"></figure><figure class="ph and"></figure></div></section>
<script>
const duo = document.querySelector('.duo')
duo.querySelectorAll('.ph').forEach(p => p.addEventListener('click', () => { duo.dataset.front = p.classList.contains('ios') ? 'ios' : 'and' }))
</script>
</body></html>`,
    readAsset: () => undefined,
    classPrefix: 'hq-',
  })
  expect(files['effects.js']).toContain('duo.dataset.front = ')
  expect(files['effects.js']).toMatch(/\? 'ios' : 'and'/)
})

test('a script that styles the names it writes into a built part keeps them beside the part class', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.hero .box { position: relative; z-index: 1 }
</style>
<script type="module" src="/grain.js"></script>
</head><body>
<section class="hero"><span class="box"></span></section>
</body></html>`,
    readAsset: (href) =>
      href === '/grain.js'
        ? "const css = '.grain { opacity: .5 } .grain.box { inset: 0 }'\nconst hero = document.querySelector('.hero')\nconst g = document.createElement('span')\ng.className = 'grain box'\nif (!hero.querySelector(':scope > .grain.box')) hero.append(g)\n"
        : undefined,
  })
  const grain = files['public/grain.js'] ?? ''
  expect(grain).toContain("tonedBuilt('grain box')")
  expect(grain).toContain(
    "g.className = 'grain box ' + tonedBuilt('grain box')",
  )
})

test.each([
  ['', 'no stop of its own'],
  [
    '@media (prefers-reduced-motion: reduce) { * { animation: none !important } }',
    'a stop on elements only',
  ],
])(
  'a rule that only stops animations below a part is a style of each descendant that animates, not a structural rule (%#: %s)',
  (stop) => {
    const { files } = importPage({
      page: 'index.html',
      html: `<!doctype html><html><head><style>
${stop}
@keyframes pulse { to { opacity: .2 } }
.viz { padding: 4px }
.viz .dot { animation: pulse 2s infinite }
.viz .ring::after { content: ''; animation: pulse 3s infinite }
.viz .bar { opacity: .5 }
@media (prefers-reduced-motion: reduce) {
  .viz *, .viz *::before, .viz *::after { animation: none !important }
}
</style></head><body>
<section class="feats"><div class="viz"><span class="dot"></span><span class="ring"></span><span class="bar"></span></div></section>
</body></html>`,
      readAsset: () => undefined,
    })
    expect(files['structural.css'] ?? '').not.toMatch(/animation: none/)
    const sketch = files['feats.sketch.tsx']!
    const part = (name: string) =>
      sketch.slice(sketch.indexOf(`    ${name}: {`)).split(/\n    \w+: \{/)[0]!
    // The page's own `*` stop already stops the dot: its animation's
    // reducedMotion carries that. No page stop reaches the ring's ::after.
    if (stop) expect(part('Dot')).not.toMatch(/@reduced-motion/)
    else
      expect(part('Dot')).toMatch(/'@reduced-motion': \{\s+animation: 'none'/)
    expect(part('Ring')).toMatch(
      /'@reduced-motion': \{\s+'::after': \{\s+animation: 'none'/,
    )
    expect(part('Bar')).not.toMatch(/animation/)
    expect(sketch).not.toMatch(/className: 'viz'/)
  },
)

test('a rule that only pauses animations reaches a built element only when something may animate it', () => {
  const page = (css: string, script = '') =>
    importPage({
      page: 'index.html',
      html: `<!doctype html><html><head><style>
.art { padding: 4px }
main > section.zz * { animation-play-state: paused !important }
${css}
</style></head><body><main>
<section class="feature" id="f"><div class="art" id="art"></div></section>
</main>
<script>
const f = document.querySelector('#f')
new IntersectionObserver(([e]) => f.classList.toggle('zz', !e.isIntersecting)).observe(f)
const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
document.querySelector('#art').appendChild(svg)
${script}
</script>
</body></html>`,
      readAsset: () => undefined,
    }).files['structural.css'] ?? ''
  expect(page('')).not.toMatch(/animation-play-state/)
  expect(page('', "svg.style.animation = 'spin 1s infinite'")).toMatch(
    /animation-play-state: paused !important/,
  )
  expect(
    page(
      '@keyframes spin { to { rotate: 1turn } }\nsvg { animation: spin 1s infinite }',
    ),
  ).toMatch(/@layer toned-built[\s\S]*animation-play-state: paused !important/)
})

test('a name a script writes only into the parts it builds, and selects, leaves the markup as a hook; another script that styles the same name itself does not keep it', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.opt { display: block }
.opt input:checked + .box { padding: 2px }
.sw .opt .box { margin: 1px }
</style>
<script type="module" src="/grain.js"></script>
</head><body>
<section class="hero"><div class="devs"><label class="opt"><input type="radio" name="d" value="ring"><span class="box"><img src="a.png" alt=""></span></label></div>
<div class="sw" id="finishes"></div></section>
<script>
const d = 'ring'
document.querySelectorAll(\`.devs input[value="\${d}"] + .box img\`).forEach((im) => { im.alt = d })
document.querySelector('#finishes').innerHTML = ['a', 'b'].map((f) => \`<label class="opt"><input type="radio" name="f" value="\${f}"><span class="box"></span></label>\`).join('')
</script>
</body></html>`,
    readAsset: (href) =>
      href === '/grain.js'
        ? "const css = '.grain.box { inset: 0 }'\nconst g = document.createElement('span')\ng.className = 'grain box'\nif (!document.querySelector(':scope > .grain.box')) document.body.append(g)\n"
        : undefined,
    classPrefix: 'hq-',
  })
  const markup = Object.entries(files)
    .filter(([path]) => path.endsWith('.tsx'))
    .map(([, text]) => text)
    .join('\n')
  expect(markup).not.toMatch(/hq-(?:opt|box)/)
  expect(markup).toContain('data-hook="box"')
  expect(files['effects.js']).toContain('+ [data-hook~=box] img')
  expect(files['effects.js']).not.toMatch(/hq-(?:opt|box)/)
  expect(files['effects.js']).toContain(
    '<span class="${tonedBuilt(\'box\')}" data-hook="box">',
  )
  // The script that styles its own names is served as it was.
  expect(files['public/grain.js']).toBeUndefined()
})

test('a class a script adds to an element it selects reaches a built element only when the built element can be what it selects', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.cfg h2 .swap { display: inline-block }
canvas.swap { opacity: 0 }
</style></head><body>
<section class="hero"><div class="cfg"><h2><span class="swap">Ring</span></h2></div><canvas id="cv"></canvas><div class="list"></div></section>
<script>
const cv = document.querySelector('#cv')
cv.classList.add('swap')
setTimeout(() => cv.classList.remove('swap'), 300)
document.addEventListener('pick', (e) => { e.target.innerHTML = \`<span>\${e.detail}</span>\` })
</script>
</body></html>`,
    classPrefix: 'hq-',
    readAsset: () => undefined,
  })
  expect(files['structural.css'] ?? '').not.toContain('cfg')
  const markup = Object.entries(files)
    .filter(([path]) => path.endsWith('.tsx'))
    .map(([, text]) => text)
    .join('\n')
  expect(markup).not.toContain('hq-cfg')
})

test('an element a script makes with only state classes is the part of its tag: the script gives it the class where it makes it', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.card .vis img { max-height: 100% }
.c-dev .vis img { position: absolute }
.c-dev .vis img.out { opacity: 0 }
</style></head><body>
<section class="hero"><article class="card c-dev"><div class="vis" id="v"><img src="a.png" alt=""></div></article></section>
<script>
const vis = document.querySelector('#v'), old = vis.querySelector('img'), ni = new Image()
ni.src = 'b.png'; ni.alt = ''; ni.className = 'out'; vis.appendChild(ni)
requestAnimationFrame(() => { ni.classList.remove('out'); old.classList.add('out') })
</script>
</body></html>`,
    classPrefix: 'hq-',
    readAsset: () => undefined,
  })
  expect(files['structural.css'] ?? '').not.toMatch(/card|vis|c-dev/)
  const markup = Object.entries(files)
    .filter(([path]) => path.endsWith('.tsx'))
    .map(([, text]) => text)
    .join('\n')
  expect(markup).not.toMatch(/hq-(?:card|vis|c-dev)/)
  expect(files['effects.js']).toContain(
    "ni = Object.assign(new Image(), { className: tonedBuilt('<img>') })",
  )
  expect(files['effects.js']).not.toContain('ni.className')
})

test('a bare rule for a class that no markup carries and the page uses only as the state of a part is a name clash: left out and reported', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.sw { width: 36px; height: 22px; background: #4C8A62 }
.sw::after { content: ""; position: absolute }
.card { display: flex; width: 352px }
.card.sw .txt { opacity: 0 }
</style></head><body>
<section class="hero"><a class="card" href="#" data-card><span class="txt">Band</span></a></section>
<script>
const card = document.querySelector('[data-card]')
card.classList.add('sw')
setTimeout(() => card.classList.remove('sw'), 260)
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  const css = files['structural.css'] ?? ''
  expect(css).not.toMatch(/sw/)
  expect(files['report.json']).toMatch(
    /no markup carries \.sw; a script adds it only as the state of \.card, which this rule does not name: a name clash, left out/,
  )
  const parts = Object.entries(files)
    .filter(([path]) => path.endsWith('.ts') || path.endsWith('.tsx'))
    .map(([, text]) => text)
    .join('\n')
  expect(parts).toMatch(/opacity: '0'/)
  expect(parts).not.toContain('36')
})

test('a page element whose state a script sets is the context provider of the built elements that read it, though no markup element reads it', () => {
  const { files } = importPage({
    page: 'index.html',
    html: `<!doctype html><html><head><style>
.bars { display: grid; gap: 4px }
.bar { padding: 14px 0 }
.track { position: relative; height: 40px }
.js .bar .fill { transform: scaleX(0); transition: transform .6s }
.js .bars.in .fill { transform: none }
.js .bar:nth-child(2) .fill { transition-delay: .1s }
</style></head><body>
<section class="cmp"><div class="bars" id="bars"><div class="bar"><span class="track"></span></div><div class="bar"><span class="track"></span></div></div></section>
<script>
document.documentElement.classList.add('js')
const box = document.querySelector('#bars')
for (const track of box.querySelectorAll('.track')) {
  const fill = document.createElement('span')
  fill.className = 'fill'
  track.appendChild(fill)
}
new IntersectionObserver(([entry]) => { if (entry.isIntersecting) box.classList.add('in') }).observe(box)
</script>
</body></html>`,
    readAsset: () => undefined,
  })
  const built = files['built.styles.ts']!
  expect(built).toContain("'@within bars:in'")
  expect(built).toContain("'@within bar:nth-child-2'")
  const styles = Object.entries(files)
    .filter(
      ([path]) => path.endsWith('.styles.ts') && path !== 'built.styles.ts',
    )
    .map(([, text]) => text)
    .join('\n')
  expect(styles).toMatch(/\$context: '[^']*\bbars\b/)
  expect(styles).toMatch(/\$context: '[^']*\bbar\b/)
})
