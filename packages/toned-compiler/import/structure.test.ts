import { expect, test } from 'vitest'

import { parseStylesheet } from './css.ts'
import { readPage, walk, type HtmlElement } from './html.ts'
import { readDynamic } from './scripts.ts'
import { parseSelectorList } from './selector.ts'
import {
  buildSections,
  builtCanMatch,
  mediaKeys,
  planRules,
  structuralSelector,
} from './structure.ts'

const css = `
.hero { padding: 16px }
.hero .title { color: #111 }
.btn { color: red }
.btn:hover { color: blue }
@media (min-width: 48rem) { .btn { padding: 8px } }
.btn.open { opacity: .5 }
.js .title { opacity: 0 }
.badge::before { content: "\\2605"; color: gold }
.hero:has(.btn) { color: red }
.title + .btn { margin: 0 }
.gone { color: red }
@supports (display: grid) { .hero { display: grid } }
`
const html = `<!doctype html><html><head>
<script>document.documentElement.classList.add('js')</script>
</head><body>
<section class="hero"><h1 class="title">Hi</h1>
<a class="btn" href="#">Go</a><a class="btn open" href="#">Go</a>
<span class="badge" style="color: green">new</span></section>
<script>document.querySelector('.btn').classList.toggle('open')</script>
</body></html>`

const setup = (sheet: string, page = html) => {
  const read = readPage(page)
  const { rules } = parseStylesheet(sheet, { origin: 'style:0', line: 1 })
  const dynamic = readDynamic(read.scripts.map((script) => script.text))
  const scope = read.sections.flatMap((section) => [...walk(section.element)])
  const planned = planRules(rules, dynamic, scope, read.root)
  const inline = new Map<
    HtmlElement,
    ReturnType<typeof parseStylesheet>['declarations']
  >()
  let firstId = 1000
  for (const style of read.inlineStyles) {
    const parsed = parseStylesheet(style.value, {
      origin: 'inline',
      line: style.line,
      inline: `element ${style.element.id}`,
      firstId,
    })
    firstId = parsed.nextId
    inline.set(style.element, parsed.declarations)
  }
  const result = buildSections(read, planned, inline, (d) => d.value)
  return { read, planned, result, dynamic }
}

test('media keys name the site queries and name the rest for the brand', () => {
  expect(mediaKeys(['@media (min-width: 48rem)'])).toEqual({
    keys: ['@md'],
    added: {},
  })
  expect(mediaKeys(['@media screen and (min-width:1024px)'])).toEqual({
    keys: ['@lg'],
    added: {},
  })
  expect(mediaKeys(['@media (max-width: 600px)'])).toEqual({
    keys: ['@max-600'],
    added: { 'max-600': '(max-width: 600px)' },
  })
  expect(
    mediaKeys(['@media (min-width: 641px) and (max-width: 980px)']),
  ).toEqual({
    keys: ['@641-980'],
    added: { '641-980': '(min-width: 641px) and (max-width: 980px)' },
  })
  expect(
    mediaKeys([
      '@media (prefers-reduced-motion: reduce) and (max-width: 760px)',
    ]),
  ).toEqual({
    keys: ['@reduced-motion-max-760'],
    added: {
      'reduced-motion-max-760':
        '(prefers-reduced-motion: reduce) and (max-width: 760px)',
    },
  })
  expect(
    mediaKeys(['@media (max-width: 640px) and (max-height: 780px)']),
  ).toEqual({
    keys: ['@max-640-max-height-780'],
    added: {
      'max-640-max-height-780': '(max-width: 640px) and (max-height: 780px)',
    },
  })
  // A feature query is a named condition too (core toggles it under
  // @supports), and nests with the media queries inside it.
  expect(mediaKeys(['@supports (display: grid)'])).toEqual({
    keys: ['@supports-display-grid'],
    added: { 'supports-display-grid': 'supports (display: grid)' },
  })
  expect(
    mediaKeys([
      '@supports (animation-timeline: scroll())',
      '@media (prefers-reduced-motion: no-preference)',
    ]),
  ).toEqual({
    keys: ['@supports-animation-timeline-scroll', '@motion'],
    added: {
      'supports-animation-timeline-scroll':
        'supports (animation-timeline: scroll())',
      motion: '(prefers-reduced-motion: no-preference)',
    },
  })
  expect(mediaKeys(['@layer base'])).toEqual({
    reason: '@layer has no toned form',
  })
})

test('rules with no toned form or no element are structural, with a reason', () => {
  const { planned } = setup(css)
  const reasons = Object.fromEntries(
    planned.map((rule) => [rule.rule.selector, rule.reason]),
  )
  expect(reasons['.hero:has(.btn)']).toBe(
    ':has(.btn) names .btn, which the port does not keep; :has() reads tags, ids, attributes and states',
  )
  // The markup decides a sibling of static classes: the first .btn follows .title.
  expect(reasons['.title + .btn']).toBeUndefined()
  expect(reasons['.gone']).toMatch(/^matches no element/)
  expect(
    planned.find((rule) => rule.rule.selector === '.hero')?.reason,
  ).toBeUndefined()
  const supported = planned.find((rule) =>
    rule.rule.atRules[0]?.startsWith('@supports'),
  )
  expect(supported?.reason).toBeUndefined()
  expect(supported?.media).toEqual(['@supports-display-grid'])
})

test('a section folds into parts with media, context, state and pseudo keys', () => {
  const { result } = setup(css)
  const [hero] = result.sections
  expect(hero!.name).toBe('hero')
  expect(hero!.styles).toEqual({
    Root: { padding: '16px', '@supports-display-grid': { display: 'grid' } },
    Title: { color: '#111', '@within js': { opacity: '0' } },
    Btn: {
      color: 'red',
      margin: '0',
      ':hover': { color: 'blue' },
      '@md': { padding: '8px' },
      ':open': { opacity: '.5' },
    },
    Btn2: {
      color: 'red',
      ':hover': { color: 'blue' },
      '@md': { padding: '8px' },
      ':open': { opacity: '.5' },
    },
    Badge: { color: 'green' },
    BadgeBefore: { color: 'gold' },
  })
  expect(hero!.states).toEqual({ open: '[data-open]' })
  expect(hero!.contexts).toEqual({ js: { root: '[data-js]' } })
  const badge = [...hero!.partOf].find(([, part]) => part === 'Badge')![0]
  expect(hero!.generated.get(badge)).toEqual({
    before: { part: 'BadgeBefore', text: '★' },
  })
  expect([...result.overrides.values()]).toEqual([
    {
      kind: 'raw',
      reason: 'pseudo-element text, written as an aria-hidden element',
    },
  ])
})

test('later or more specific rules win within a part, and a write the source never applies is dropped', () => {
  const { result } = setup(`
.btn { color: red; padding: 1px }
.btn:hover { color: blue }
.hero .btn { color: green }
.btn { padding: 2px }
.btn:hover { transition-delay: .1s }
.btn { transition: color .2s }
.btn::after { color: gold }
`)
  expect(result.sections[0]!.styles['Btn']).toEqual({
    color: 'green',
    padding: '2px',
    // A longhand stays when its shorthand comes earlier or lighter.
    ':hover': { transitionDelay: '.1s' },
    transition: 'color .2s',
    // The host's color does not reach its pseudo-element.
    '::after': { color: 'gold' },
  })
  expect(result.notes).toEqual([
    'Btn: `.btn:hover` color is dead in the source, where `.hero .btn` always wins; dropped',
  ])
})

test('structural selectors read state attributes and anchor to the import', () => {
  const dynamic = {
    stateClasses: new Set(['open', 'js']),
    documentClasses: new Set(['js']),
    dynamicAttributes: new Set<string>(),
  }
  const [a, b] = parseSelectorList('.title + .btn.open::after, .js .x:has(.y)')
  expect(structuralSelector(a!, dynamic)).toBe(
    '.title:where([data-toned-import], [data-toned-import] *) + .btn[data-open]::after',
  )
  expect(structuralSelector(b!, dynamic)).toBe('[data-js] .x:has(.y)')
})

test('a state class inside a pseudo-class reads its attribute, and the document stays unanchored', () => {
  const dynamic = {
    stateClasses: new Set(['open', 'js']),
    documentClasses: new Set(['js']),
    dynamicAttributes: new Set<string>(),
  }
  const [a, b] = parseSelectorList(
    ':root:not(.js):has(#ring:checked) [data-for="band"], .menu:not(.open) .x',
  )
  expect(structuralSelector(a!, dynamic)).toBe(
    ':root:not([data-js]):has(#ring:checked) [data-for="band"]',
  )
  expect(structuralSelector(b!, dynamic)).toBe(
    '.menu:not([data-open]):where([data-toned-import], [data-toned-import] *) .x',
  )
})

test('a rule that matches nothing says whether a script builds its subject or nothing uses it', () => {
  const sheet = `
.toast .msg { color: red }
model-viewer { display: block }
.chip.on { color: blue }
.gone { color: red }
`
  const page = `<!doctype html><html><body>
<section class="hero"><h1>Hi</h1></section>
<script>
const t = document.createElement('div'); t.className = 'toast'
t.innerHTML = \`<span class="msg x">\${text}</span>\`
document.body.append(document.createElement('model-viewer'))
const c = document.createElement('i'); c.className = 'chip'; c.classList.toggle('on'); mount(c)
</script>
</body></html>`
  const { planned } = setup(sheet, page)
  const reasons = Object.fromEntries(
    planned.map((rule) => [rule.rule.selector, rule.reason]),
  )
  const built = 'matches no element in the markup; a script builds it'
  expect(reasons['.toast .msg']).toBe(built)
  expect(reasons['model-viewer']).toBe(built)
  expect(reasons['.chip.on']).toBe(built)
  expect(reasons['.gone']).toBe(
    'matches no element in the markup, and no script builds it: unused',
  )
})

test('a rule that matches nothing is unused when what a script builds lands where it cannot reach', () => {
  const sheet = `
.trust > div { color: red }
.bars .fill { width: 0 }
.track .fill { width: 0 }
`
  const page = `<!doctype html><html><body>
<section class="hero"><div class="trust"><span>x</span></div>
<div class="bars"><div class="track"></div></div><div class="lights"></div></section>
<script>
for (const t of document.querySelectorAll('.track')) t.innerHTML = '<span class="fill"></span>'
document.querySelector('.lights').innerHTML = '<div class="bulb"></div>'
</script>
</body></html>`
  const { planned } = setup(sheet, page)
  const reasons = Object.fromEntries(
    planned.map((rule) => [rule.rule.selector, rule.reason]),
  )
  // The script builds a div, but into .lights, never under .trust.
  expect(reasons['.trust > div']).toBe(
    'matches no element in the markup, and no script builds it: unused',
  )
  const built = 'matches no element in the markup; a script builds it'
  expect(reasons['.bars .fill']).toBe(built)
  expect(reasons['.track .fill']).toBe(built)
})

test('a fragment a script builds into a container it reached by a loop, a callback or a mount function is placed there', () => {
  const page = readPage(`<!doctype html><html><body>
<a class="logo"><svg><use href="#mark"></use></svg></a>
<div class="bars"><div class="track"></div></div>
<figure data-chart=""></figure><figure data-lines=""></figure>
<div class="scope"><div class="anns"></div></div>
</body></html>`)
  const inline = `
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)]
const box = $('.bars')
$$('.track', box).forEach(t => {
  t.innerHTML = '<span class="fill"></span>'
})
function later() {
  const t = performance.now()
  return t
}
const scope = $('.scope'), anns = $('.anns', scope)
anns.innerHTML = notes.map(n => \`<span class="ann">\${n}</span>\`).join('')
`
  const chart = `
export function mountChart(el, opts = {}) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const g = document.createElementNS(svg.namespaceURI, 'g')
  svg.appendChild(g)
  el.appendChild(svg)
  const label = document.createElement('div')
  label.className = 'label'
  el.appendChild(label)
}
for (const el of document.querySelectorAll('[data-chart]')) mountChart(el)
`
  const lines = `
export function mountLines(host) {
  const canvas = document.createElement('canvas')
  host.appendChild(canvas)
}
export function mountAll(root = document) {
  return [...root.querySelectorAll('[data-lines]')].map(el => mountLines(el))
}
`
  // This page has no [data-absent]: what mounts there never lands.
  const absent = `
export function mountAbsent(el) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  el.append(svg)
}
document.querySelectorAll('[data-absent]').forEach(mountAbsent)
`
  const dynamic = readDynamic([inline, chart, lines, absent])
  const can = (selector: string) => builtCanMatch(selector, dynamic, page.root)
  expect(can('.track .fill')).toBe(true)
  expect(can('.anns .ann')).toBe(true)
  expect(can('[data-chart] svg g')).toBe(true)
  expect(can('[data-chart] > .label')).toBe(true)
  expect(can('[data-lines] canvas')).toBe(true)
  // Nothing the scripts build lands in the logo, or as a child of the bars or the scope.
  expect(can('.logo svg')).toBe(false)
  expect(can('.logo g')).toBe(false)
  expect(can('.logo canvas')).toBe(false)
  expect(can('.bars > .fill')).toBe(false)
  expect(can('.scope > .ann')).toBe(false)
})

test('an element a factory function returns goes where its call is inserted, beside a parent reached through the element it was given', () => {
  const page = readPage(`<!doctype html><html><body>
<figure class="photo"><img src="a.jpg"></figure>
<div class="stack"><img src="b.jpg"><video src="c.mp4"></video></div>
<p class="key"><span>Key</span></p>
</body></html>`)
  const grain = `
const MEDIA = 'img, video'
const overlay = box => {
  const g = document.createElement('span')
  g.className = box ? 'grain box' : 'grain'
  return g
}
function add(el) {
  const p = el.parentElement
  if (p.children.length > 1) {
    p.append(overlay(true))
    return
  }
  el.after(overlay(false))
}
const scan = root => root.querySelectorAll(MEDIA).forEach(add)
scan(document)
new MutationObserver(ms =>
  ms.forEach(m =>
    m.addedNodes.forEach(n => {
      if (n.matches(MEDIA)) add(n)
      else scan(n)
    }),
  ),
)
`
  const dynamic = readDynamic([grain])
  const can = (selector: string) => builtCanMatch(selector, dynamic, page.root)
  expect(can('.photo > .grain')).toBe(true)
  expect(can('.stack > .grain.box')).toBe(true)
  expect(can('img + span')).toBe(true)
  // The overlay lands only beside media: never in the key, nor inside an image.
  expect(can('.key span')).toBe(false)
  expect(can('img span')).toBe(false)
})

test('a small fragment placed beside many elements stays where it is placed', () => {
  const photos = Array.from(
    { length: 120 },
    (_, index) => `<figure><img src="${index}.jpg"></figure>`,
  ).join('')
  const page = readPage(
    `<!doctype html><html><body>${photos}<p class="key"><span>Key</span></p></body></html>`,
  )
  const dynamic = readDynamic([
    `document.querySelectorAll('img').forEach(el => {
  const g = document.createElement('span')
  g.className = 'grain'
  el.after(g)
})`,
  ])
  const can = (selector: string) => builtCanMatch(selector, dynamic, page.root)
  expect(can('figure > .grain')).toBe(true)
  expect(can('.key span')).toBe(false)
})

test('a sibling in a selector shares its parent, so what is above it still decides where a built element can match', () => {
  const page = readPage(`<!doctype html><html><body>
<div class="terms"><div>a</div><div>b</div></div>
<p class="msg"><span>a</span></p>
<div class="host"></div>
</body></html>`)
  const dynamic = readDynamic([
    `document.querySelector('.host').innerHTML = '<div>x</div><span>y</span>'`,
  ])
  const can = (selector: string) => builtCanMatch(selector, dynamic, page.root)
  expect(can('.host div + span')).toBe(true)
  expect(can('.host > div + span')).toBe(true)
  expect(can('body .host > * ~ span')).toBe(true)
  // The built div and span land in the host, never in the terms or the message.
  expect(can('.terms div + div')).toBe(false)
  expect(can('.msg > span + span')).toBe(false)
})

test('an !important declaration takes part in the cascade above every normal one, inline styles too', () => {
  const { result, planned } = setup(`
.btn { color: red !important }
.hero .btn { color: green }
.btn:hover { color: blue }
.hero > :nth-child(2) { opacity: .5 !important }
.hero > * { opacity: 1 }
`)
  expect(
    planned.find((rule) => rule.rule.selector === '.btn')?.reason,
  ).toBeUndefined()
  const { styles } = result.sections[0]!
  // The !important red is the color on hover too: the hover write is dead.
  expect(styles['Btn']).toEqual({
    color: 'red',
    opacity: '1',
    ':nth-child-2': { opacity: '.5' },
  })
  expect(styles['Badge']).toEqual({
    color: 'green',
    opacity: '1',
    ':nth-child-2': { opacity: '.5' },
  })
  expect(result.notes.join('\n')).toMatch(
    /Btn: `.btn:hover` color is dead in the source, where `.btn` always wins/,
  )
})

test('a branch holding an !important value comes after every sibling branch that writes the same property', () => {
  const { result } = setup(`
.btn:hover { padding: 1px }
.js .btn { color: green; transition: color .2s }
.btn:hover { color: blue !important; transition-delay: .1s !important }
`)
  const btn = result.sections[0]!.styles['Btn']!
  expect(Object.keys(btn)).toEqual(['@within js', ':hover'])
  expect(btn[':hover']).toEqual({
    padding: '1px',
    color: 'blue',
    transitionDelay: '.1s',
  })
  expect(result.notes.join('\n')).toMatch(
    /Btn: `:hover` moved after `@within js` so its !important color wins/,
  )
})

test('branches that each hold an !important value keep their order', () => {
  const { result } = setup(`
.hero > :nth-child(2) { opacity: .5 !important }
.hero > :nth-child(3) { opacity: .6 !important }
`)
  expect(result.notes.filter((n) => n.includes('moved'))).toEqual([])
  expect(Object.keys(result.sections[0]!.styles['Title']!)).toEqual([
    ':nth-child-2',
    ':nth-child-3',
  ])
})

test('a context found by position is provided by the elements that hold its readers', () => {
  const sheet = `.dots [aria-current="true"] i { opacity: 1 }`
  const page = `<!doctype html><html><body>
<section class="hero"><div class="dots">
<button aria-current="true"><i></i></button><button><i></i></button><span>x</span>
</div></section>
<script>document.querySelector('button').setAttribute('aria-current', 'true')</script>
</body></html>`
  const { result } = setup(sheet, page)
  const [hero] = result.sections
  expect(hero!.contexts).toEqual({
    'dots-aria-current': { states: ['aria-current-true'], providers: 'any' },
  })
  expect(hero!.styles).toEqual({
    Root: {},
    Button: { $context: 'dots-aria-current' },
    I: { '@within dots-aria-current:aria-current-true': { opacity: '1' } },
  })
  const parts = [...hero!.partOf.entries()].map(([el, part]) => [el.tag, part])
  expect(parts.filter(([tag]) => tag === 'span')).toEqual([])
})

test('a play state under a universal subject reaches only the elements that animate', () => {
  const sheet = `.spin { animation: turn 1s infinite }
.glow::after { content: ''; animation: pulse 2s infinite }
.strip.zz * , .strip.zz *::after { animation-play-state: paused !important }`
  const page = `<!doctype html><html><body>
<section class="strip"><i class="spin"></i><b>still</b><span class="glow"></span></section>
<script>document.querySelector('.strip').classList.toggle('zz', true)</script>
</body></html>`
  const { planned, result } = setup(sheet, page)
  const [strip] = result.sections
  expect(planned[2]!.reason).toBeUndefined()
  const within = Object.keys(strip!.styles['Spin']!).find((key) =>
    key.startsWith('@within'),
  )!
  expect(strip!.styles['Spin']![within]).toEqual({ animationPlayState: 'paused' })
  expect(strip!.styles['Glow']![within]).toEqual({
    '::after': { animationPlayState: 'paused' },
  })
  expect(strip!.styles['B']).toBeUndefined()
})

test('a rule naming its subjects in :is() styles each branch, ranked as written', () => {
  const sheet = `.spin, .ring i { animation: turn 1s infinite }
.ring i { animation-play-state: running }
.hero.zz :is(.spin, .ring i) { animation-play-state: paused !important }`
  const page = `<!doctype html><html><body>
<section class="hero"><i class="spin"></i><b class="ring"><i></i></b></section>
<script>document.querySelector('.hero').classList.toggle('zz', true)</script>
</body></html>`
  const { planned, result } = setup(sheet, page)
  expect(planned[2]!.reason).toBeUndefined()
  const [hero] = result.sections
  const paused = (part: string) =>
    Object.entries(hero!.styles[part]!).find(([key]) =>
      key.startsWith('@within'),
    )?.[1]
  expect(paused('Spin')).toEqual({ animationPlayState: 'paused' })
  expect(paused('I')).toEqual({ animationPlayState: 'paused' })
})

// Toned lets the later of two blocks that both apply win, so key order must
// follow the cascade, not only the first write of each branch.
const ordered = (rules: unknown): unknown =>
  rules && typeof rules === 'object'
    ? Object.entries(rules).map(([key, value]) => [key, ordered(value)])
    : rules

test('a branch holding a write that beats a later sibling moves after it', () => {
  const { result } = setup(`
.btn.open { padding: 2px }
@media (max-width: 980px) { .btn { margin: 0 } .hero .btn { padding: 3px } }
`)
  expect(ordered(result.sections[0]!.styles['Btn'])).toEqual(
    ordered({
      ':open': { padding: '2px' },
      '@max-980': { margin: '0', padding: '3px' },
    }),
  )
  expect(result.notes.join('\n')).toMatch(
    /`@max-980` moved after `:open` so its padding wins/,
  )
})

test('a compound that beats a sibling state, while that state beats its branch, nests under the state', () => {
  const { result } = setup(`
.btn { padding: 1px }
.btn.open { padding: 2px }
@media (max-width: 980px) { .btn, .btn.open { padding: 3px } }
`)
  expect(ordered(result.sections[0]!.styles['Btn'])).toEqual(
    ordered({
      padding: '1px',
      '@max-980': { padding: '3px' },
      ':open': { padding: '2px', '@max-980': { padding: '3px' } },
    }),
  )
})

test('a scroll button state stays inside the scroll button block, and an ancestor state stays outside it', () => {
  const { result } = setup(
    `
.njs { overflow-x: auto }
.njs::scroll-button(*) { opacity: 0 }
.njs::scroll-button(*):disabled { opacity: .35 }
.njs::scroll-button(left) { content: "<" }
.njg:hover .njs::scroll-button(*) { opacity: 1 }
.njs figure::scroll-marker { opacity: .5 }
.njs figure::scroll-marker:target-current { opacity: 1 }
`,
    `<!doctype html><html><body><section class="njg"><div class="njs"><figure>a</figure></div></section></body></html>`,
  )
  const styles = result.sections[0]!.styles
  const carousel = Object.values(styles).find(
    (part) => '::scroll-button(*)' in part,
  )!
  expect(carousel['::scroll-button(*)']).toEqual({
    opacity: '0',
    ':disabled': { opacity: '.35' },
  })
  expect(carousel['::scroll-button(left)']).toEqual({ content: '"<"' })
  const hovered = Object.entries(carousel).find(([key]) =>
    key.startsWith('@within'),
  )![1] as Record<string, unknown>
  expect(hovered).toEqual({ '::scroll-button(*)': { opacity: '1' } })
  const figure = Object.values(styles).find(
    (part) => '::scroll-marker' in part,
  )!
  expect(figure['::scroll-marker']).toEqual({
    opacity: '.5',
    ':target-current': { opacity: '1' },
  })
})

test('a pseudo-class after a pseudo-element that is not its own state stops the plan', () => {
  const { planned } = setup(
    `.njs { overflow-x: auto }
.njs::scroll-button(left):hover { opacity: 1 }`,
    `<!doctype html><html><body><section><div class="njs">a</div></section></body></html>`,
  )
  expect(
    planned.find((rule) => rule.rule.selector.includes('left'))?.reason,
  ).toMatch(/::scroll-button\(left\) has no state :hover of its own/)
})

test('a sibling state is provided by the parent holding both, when the markup confirms it', () => {
  const { result, planned } = setup(
    `.opt input:checked + .box { background: white }`,
    `<!doctype html><html><body><section><label class="opt"><input type="radio" name="a"><span class="box">A</span></label><label class="opt"><input type="radio" name="a"><span class="box">B</span></label></section></body></html>`,
  )
  expect(planned[0]!.reason).toBeUndefined()
  const section = result.sections[0]!
  const box = Object.values(section.styles).find((part) =>
    Object.keys(part).some((key) => key.startsWith('@within holds-input')),
  )
  expect(box).toEqual({
    '@within holds-input:has-child-input-checked': { background: 'white' },
  })
  expect(section.contexts['holds-input']).toEqual({
    states: ['has-child-input-checked'],
  })
  expect(section.states['has-child-input-checked']).toBe(
    ':has(> input:checked)',
  )
  const providers = Object.values(section.styles).filter(
    (part) => part['$context'] === 'holds-input',
  )
  expect(providers).toHaveLength(1)
})

test('a sibling state stops the plan when a parent holds two such siblings', () => {
  const { planned } = setup(
    `.opt input:checked + .box { background: white }`,
    `<!doctype html><html><body><section><label class="opt"><input type="radio" name="a"><span class="box">A</span><input type="radio" name="b"></label></section></body></html>`,
  )
  expect(planned[0]!.reason).toMatch(
    /\.opt input \+ \.box: its parent holds 2 input/,
  )
})

test('a context an ancestor class provides answers from any enclosing provider, as the descendant selector does', () => {
  const { result } = setup(
    `.feats.in .card { opacity: 1 }`,
    `<!doctype html><html><body><section class="feats"><div class="card">a</div></section><script>document.querySelector('.feats').classList.add('in')</script></body></html>`,
  )
  expect(result.sections[0]!.contexts['feats']).toEqual({
    states: ['in'],
    providers: 'any',
  })
})

test('an ancestor known only by a state a script sets on an element is provided by that element, not by the document', () => {
  const { result } = setup(
    `.open .plus { transform: rotate(45deg) }`,
    `<!doctype html><html><body><section class="wk"><figure><button class="plus">+</button></figure></section><script>const b = document.querySelector('.plus'); b.addEventListener('click', () => { const fig = b.closest('figure'); fig.classList.toggle('open', true) })</script></body></html>`,
  )
  const contexts = result.sections[0]!.contexts
  expect(Object.values(contexts).some((context) => 'root' in context)).toBe(
    false,
  )
  expect(Object.values(contexts)).toContainEqual(
    expect.objectContaining({ states: ['open'], providers: 'any' }),
  )
})
