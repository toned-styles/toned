import { expect, test } from 'vitest'

import { importPage } from './index.ts'
import { importSite, mergeBrands, pageNames } from './site.ts'

const page = (style: string, body: string) =>
  `<!doctype html><html><head><style>${style}</style></head><body>${body}</body></html>`

const home = page(
  `:root { --ink: #1e1b19 }
.hero { color: var(--ink); padding: 24px }
.hero[aria-pressed] { color: #b4573f }
.foot { color: #3a3531; padding: 12px }
@keyframes spin { to { rotate: 1turn } }
.dot { animation: spin 2s linear infinite }`,
  `<section class="hero"><i class="dot"></i></section><footer class="foot">f</footer>`,
)
const order = page(
  `:root { --ink: #1e1b19 }
.buy { color: var(--ink); padding: 24px }
.buy[aria-current] { color: #46677a }
.foot { color: #3a3531; padding: 12px }
@keyframes spin { 50% { scale: -1 1 } }
.dot { animation: spin 2s linear infinite }`,
  `<section class="buy"><i class="dot"></i></section><footer class="foot">f</footer>`,
)
const site = (pages: { path: string; html: string }[]) =>
  importSite({
    pages: pages.map((p) => ({ ...p, readAsset: () => undefined })),
    exact: true,
  })

test('page names: the path under the pages’ common folder, the top index is home', () => {
  expect(
    pageNames(['directions/b9/index.html', 'directions/b9/order/index.html']),
  ).toEqual(['home', 'order'])
  expect(pageNames(['a/index.html', 'a/faq.html', 'a/x/y/index.html'])).toEqual(
    ['home', 'faq', 'x-y'],
  )
  expect(() => pageNames(['x/faq.html', 'x/faq/index.html'])).toThrow(
    /two pages are named faq/,
  )
})

test('one brand and one vocabulary at the top; each page in its own folder', () => {
  const { files } = site([
    { path: 'b9/index.html', html: home },
    { path: 'b9/order/index.html', html: order },
  ])
  const names = Object.keys(files)
  expect(names).toContain('brand.ts')
  expect(names).toContain('vocabulary.ts')
  expect(names).not.toContain('home/brand.ts')
  expect(names).not.toContain('order/vocabulary.ts')
  for (const file of [
    'home/hero.sketch.tsx',
    'home/hero.styles.ts',
    'home/page.tsx',
    'home/structural.css',
    'home/report.json',
    'order/buy.styles.ts',
    'order/foot.tsx',
    'order/effects.js',
  ])
    expect(names).toContain(file)
  expect(files['home/hero.styles.ts']).toContain(
    "import { brand } from '../brand.ts'",
  )
  expect(files['home/hero.sketch.tsx']).toContain("from '../../define.ts'")
  // A colour only the order page uses is a token of the one vocabulary.
  const brand = files['brand.ts']!
  expect(brand).toMatch(/#46677a/i)
  // Both pages' states.
  expect(brand).toMatch(/'aria-pressed': '\[aria-pressed\]'/)
  expect(brand).toMatch(/'aria-current': '\[aria-current\]'/)
})

test('one value on two pages is one token, as on one page', () => {
  const { files } = site([
    { path: 'index.html', html: home },
    { path: 'order.html', html: order },
  ])
  const tones = files['brand.ts']!.match(/'#3A3531'/gi) ?? []
  expect(tones).toHaveLength(1)
})

test('an animation two pages define differently is renamed for the later page and reported', () => {
  const { files, report } = site([
    { path: 'index.html', html: home },
    { path: 'order/index.html', html: order },
  ])
  expect(files['home/hero.styles.ts']).toContain("animation: 'spin'")
  expect(files['order/buy.styles.ts']).toContain("animation: 'spin-order'")
  expect(files['brand.ts']).toMatch(/\n {4}spin: \{/)
  expect(files['brand.ts']).toMatch(/\n {4}'spin-order': \{/)
  expect(report.conflicts).toEqual([
    {
      kind: 'animation',
      name: 'spin',
      pages: ['home', 'order'],
      resolution: 'order uses spin-order',
    },
  ])
  expect(files['report.md']).toContain('spin-order')
})

test('the same animation on two pages is one', () => {
  const { files, report } = site([
    { path: 'index.html', html: home },
    { path: 'again.html', html: home },
  ])
  expect(files['brand.ts']).not.toContain('spin-again')
  expect(report.conflicts).toEqual([])
})

test('a root variable two pages set differently names the later page’s token apart', () => {
  const other = order.replace(
    ':root { --ink: #1e1b19 }',
    ':root { --ink: #0e0c0b }',
  )
  const { files, report } = site([
    { path: 'index.html', html: home },
    { path: 'order/index.html', html: other },
  ])
  expect(files['brand.ts']).toMatch(/'ink',/)
  expect(files['brand.ts']).toMatch(/'ink-order'/)
  expect(report.conflicts).toContainEqual({
    kind: 'root variable',
    name: '--ink',
    pages: ['home', 'order'],
    resolution: 'order names its value ink-order',
  })
})

test('a document field two pages declare differently is each page’s, and marks its root', () => {
  const stops = `@media (prefers-reduced-motion: reduce) { * { animation: none !important } }`
  const reset = `* { box-sizing: border-box }`
  const { files } = site([
    {
      path: 'index.html',
      html: home.replace('</style>', `${reset}${stops}</style>`),
    },
    {
      path: 'order/index.html',
      html: order.replace('</style>', `${reset}</style>`),
    },
  ])
  const brand = files['brand.ts']!
  // Shared alike: the site's. Declared apart: the page's.
  expect(brand).toMatch(/boxSizing: 'border-box'/)
  expect(brand).toMatch(
    /pages: \{\s*home: \{\s*reducedMotion: \['animations'\]/,
  )
  expect(brand).not.toMatch(/order: \{\s*reducedMotion/)
  expect(files['home/head.ts']).toMatch(/'data-page': 'home'/)
  expect(files['order/head.ts']).not.toMatch(/data-page/)
})

test('a parameter a page reads as a number and another as a list is refused', () => {
  const numeric = page(
    `.a { translate: 0 calc(var(--p) * -4px) } .a.on { --p: 2 }`,
    `<section class="a"></section><script>el.classList.toggle('on')</script>`,
  )
  const listed = page(
    `.b { padding: var(--p) } .b.on { --p: 4px }`,
    `<section class="b"></section><script>el.classList.toggle('on')</script>`,
  )
  expect(() =>
    site([
      { path: 'index.html', html: numeric },
      { path: 'b.html', html: listed },
    ]),
  ).toThrow(/parameter --p is a number on home and a list on b/)
})

test('a parameter one page registers holds the values every page sets', () => {
  const listed = page(
    `.a { color: var(--tint) } .a.on { --tint: #111 }`,
    `<section class="a"></section><script>el.classList.toggle('on')</script>`,
  )
  const registered = page(
    `@property --tint { syntax: '<color>'; inherits: true; initial-value: #fff }
.b { color: var(--tint); transition: --tint 1s } .b.on { --tint: #222 }`,
    `<section class="b"></section><script>el.classList.toggle('on')</script>`,
  )
  const { files } = site([
    { path: 'index.html', html: listed },
    { path: 'b.html', html: registered },
  ])
  expect(files['brand.ts']).toContain(`'--tint': {
      syntax: '<color>',
      initial: '#fff',
      inherits: true,
      values: ['#111', '#222'],
    },`)
})

test('a parameter two pages register apart is refused', () => {
  const at = (initial: string) =>
    page(
      `@property --tint { syntax: '<color>'; inherits: true; initial-value: ${initial} }
.a { color: var(--tint) } .a.on { --tint: #111 }`,
      `<section class="a"></section><script>el.classList.toggle('on')</script>`,
    )
  expect(() =>
    site([
      { path: 'index.html', html: at('#fff') },
      { path: 'b.html', html: at('#000') },
    ]),
  ).toThrow(/parameter --tint is registered apart on home and b/)
})

test('a state two pages name alike but define apart is refused', () => {
  const part = (states: Record<string, string>) => ({
    states,
    media: {},
    contexts: {},
    animations: {},
    parameters: {},
    document: {},
    runtime: [],
  })
  expect(() =>
    mergeBrands([
      { name: 'home', ...part({ x: '[data-x]' }) },
      { name: 'b', ...part({ x: '[aria-x]' }) },
    ]),
  ).toThrow(/state x is \[data-x\] on home and \[aria-x\] on b/)
})

test('a section identical on two pages is reported as a candidate to share', () => {
  const { report } = site([
    { path: 'index.html', html: home },
    { path: 'order/index.html', html: order },
  ])
  expect(report.shared).toContainEqual({
    section: 'foot',
    pages: ['home', 'order'],
  })
  expect(report.shared.map((s) => s.section)).not.toContain('hero')
})

test('--route applies to every page', () => {
  const linked = (body: string) => page('.n { color: #111111 }', body)
  const { files } = importSite({
    pages: [
      {
        path: 'b9/index.html',
        html: linked('<nav class="n"><a href="/b9/order/">o</a></nav>'),
        readAsset: () => undefined,
      },
      {
        path: 'b9/order/index.html',
        html: linked('<nav class="n"><a href="/b9/">h</a></nav>'),
        readAsset: () => undefined,
      },
    ],
    routes: { '/b9/': '/next', '/b9/order/': '/next/order' },
  })
  expect(files['home/n.tsx']).toContain('href="/next/order"')
  expect(files['order/n.tsx']).toContain('href="/next"')
})

test('a site of one page writes what importPage writes, under its folder', () => {
  const single = importPage({
    page: 'index.html',
    html: home,
    readAsset: () => undefined,
    exact: true,
  })
  const { files } = site([{ path: 'index.html', html: home }])
  expect(files['home/hero.sketch.tsx']).toBe(
    single.files['hero.sketch.tsx']!.replace(
      "'../define.ts'",
      "'../../define.ts'",
    ),
  )
  expect(files['brand.ts']).toBe(single.files['brand.ts'])
})
