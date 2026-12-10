import { transform } from 'lightningcss'
import { expect, test } from 'vitest'

import { parseStylesheet } from './css.ts'
import {
  brandSource,
  effectsSource,
  literal,
  sketchSource,
  structuralCss,
} from './emit.ts'
import { readPage, walk } from './html.ts'
import { buildSections, planRules } from './structure.ts'
import type { Vocabulary } from './vocabulary.ts'

const dynamic = {
  stateClasses: new Set(['open', 'js']),
  documentClasses: new Set(['js']),
  dynamicAttributes: new Set<string>(),
}

test('literal writes plain data as source', () => {
  expect(literal({ a: '1', 'b-c': { ':hover': "it's" } })).toBe(
    "{\n  a: '1',\n  'b-c': {\n    ':hover': 'it\\'s',\n  },\n}",
  )
})

test('a section becomes a sketch with spreads, kept classes and generated text', () => {
  const page = readPage(`<!doctype html><html><body>
<section class="hero" id="top"><h1 class="title">Fish &amp; chips</h1>
<p class="lede">One <em>two</em> three</p>
<button class="btn open x-hook" onclick="go()" disabled>Go</button>
<label for="a" class="note">x</label><img src="a.png" alt="">
<svg viewBox="0 0 1 1" stroke-width="2"><use href="#i"></use></svg>
</section></body></html>`)
  const { rules } = parseStylesheet(
    `.hero{padding:16px} .title{color:red} .btn{color:blue} .btn.open{opacity:.5}
     .lede em::after{content:"*";color:red} .x-hook + .note{color:red}`,
    { origin: 'style:0', line: 1 },
  )
  const scope = [...walk(page.sections[0]!.element)]
  const planned = planRules(rules, dynamic, scope)
  const { sections } = buildSections(page, planned, new Map(), (d) => d.value)
  const dropped: { line: number; reason: string }[] = []
  const source = sketchSource(sections[0]!, {
    sketchModule: '../define.ts',
    keptClasses: new Set(['x-hook', 'note']),
    stateClasses: dynamic.stateClasses,
    dropped,
  })
  expect(source).toBe(`import { defineSketch } from '../define.ts'

/** Local states the conditions read, by alias. */
export const states = {
  open: '[data-open]',
} as const

export default defineSketch({
  name: 'top',
  states,
  styles: {
    Root: {
      padding: '16px',
    },
    Title: {
      color: 'red',
    },
    Em: {},
    EmAfter: {
      color: 'red',
    },
    Btn: {
      color: 'blue',
      ':open': {
        opacity: '.5',
      },
    },
    Note: {
      color: 'red',
    },
  },
  Page: ({ s }) => (
    <section {...s.Root} data-toned-import="" id="top">
      <h1 {...s.Title}>{"Fish & chips"}</h1>
      <p>
        {"One "}
        <em {...s.Em}>
          two
          <span {...s.EmAfter} aria-hidden="true">*</span>
        </em>
        {" three"}
      </p>
      <button {...s.Btn} className={\`\${s.Btn.className} x-hook\`} data-open="" disabled>Go</button>
      <label {...s.Note} className={\`\${s.Note.className} note\`} htmlFor="a">x</label>
      <img src="a.png" alt="" />
      <svg viewBox="0 0 1 1" strokeWidth="2">
        <use href="#i" />
      </svg>
    </section>
  ),
})
`)
  expect(dropped).toEqual([
    { line: 4, reason: 'inline handler onclick on <button>' },
  ])
})

test('structural CSS keeps the rule, anchored, inside its at-rules', () => {
  const { rules } = parseStylesheet(
    `@media (max-width: 600px) { .a:has(.b) { color: red; gap: 0 !important } }
@keyframes spin { to { transform: rotate(1turn) } }`,
    { origin: 'style:0', line: 1 },
  )
  const reasons = new Map(
    rules.flatMap((rule) => rule.declarations).map((d) => [d.id, 'why']),
  )
  expect(structuralCss(rules, reasons, dynamic))
    .toBe(`@media (max-width: 600px) {
  /* why (line 1) */
  .a:has(.b):where([data-toned-import], [data-toned-import] *) {
    color: red;
    gap: 0 !important;
  }
}

@keyframes spin {
  /* why (line 2) */
  to {
    transform: rotate(1turn);
  }
}
`)
})

test('structural CSS writes a list that reads :has() one rule per selector, so the minifier keeps each one a plain selector', () => {
  const { rules } = parseStylesheet(
    `:root:has(#a:checked) .x, :root:has(#b:checked) .y { display: none !important }`,
    { origin: 'style:0', line: 1 },
  )
  const reasons = new Map(
    rules.flatMap((rule) => rule.declarations).map((d) => [d.id, 'why']),
  )
  const css = structuralCss(rules, reasons, dynamic)
  expect(css).toBe(`/* why (line 1) */
:root:has(#a:checked) .x {
  display: none !important;
}
:root:has(#b:checked) .y {
  display: none !important;
}
`)
  // Vite's default CSS targets: a list with :has() would become :is(…), which Chrome cannot file by class.
  const minified = transform({
    filename: 'structural.css',
    code: Buffer.from(css),
    minify: true,
    targets: {
      chrome: 111 << 16,
      firefox: 114 << 16,
      safari: (16 << 16) | (4 << 8),
    },
  }).code.toString()
  expect(minified).not.toContain(':is(')
})

test('effects wrap each inline script in a block', () => {
  expect(
    effectsSource('index.html', [
      {
        line: 3,
        code: "document.documentElement.toggleAttribute('data-js', true)",
      },
      { line: 9, code: 'import x from "y"', skipped: 'a module import' },
    ]),
  ).toContain(
    "  // index.html line 3\n  {\n    document.documentElement.toggleAttribute('data-js', true)\n  }\n}",
  )
})

test('the brand names every token and carries the variable values', () => {
  const vocab: Vocabulary = {
    colors: { ink: '#111111' },
    alphas: [12],
    fonts: { sans: 'Inter, sans-serif' },
    type: { 'type-1': { fontFamily: 'Inter, sans-serif', fontSize: '1rem' } },
    radii: { r8: '8px' },
    shadows: {},
    materials: { 'material-1': 'blur(12px)' },
    widths: {},
    fluid: {},
    ease: 'ease-out',
    durations: { d200: 200 },
  }
  const source = brandSource(vocab, 'b9', { js: { root: '[data-js]' } }, {})
  expect(source).toContain("fontFamily: 'var(--font-sans)'")
  expect(source).toContain(
    "'material-1': {\n      backdropFilter: 'blur(12px)',",
  )
  expect(source).toContain('base: 320')
  expect(source).toContain("contexts: {\n    js: {\n      root: '[data-js]',")
  expect(source).toContain("'--color-ink': '#111111'")
})

test('<noscript> markup is styled and written as elements, not a string', () => {
  const page = readPage(`<!doctype html><html><body>
<section class="buy"><noscript><span class="njsw"><b class="opt">A</b></span></noscript></section></body></html>`)
  const { rules } = parseStylesheet(
    `.njsw{display:flex} .njsw .opt{color:red}`,
    {
      origin: 'style:0',
      line: 1,
    },
  )
  const scope = [...walk(page.sections[0]!.element)]
  const planned = planRules(rules, dynamic, scope)
  expect(planned.every((rule) => rule.kind !== 'structural')).toBe(true)
  const { sections } = buildSections(page, planned, new Map(), (d) => d.value)
  const source = sketchSource(sections[0]!, {
    sketchModule: '../define.ts',
    keptClasses: new Set(),
    stateClasses: dynamic.stateClasses,
    dropped: [],
  })
  expect(source).toMatch(
    /<noscript>\s*<span \{\.\.\.s\.Njsw\}>\s*<b \{\.\.\.s\.Opt\}>A<\/b>/,
  )
  expect(source).not.toContain('"<span')
})

test('effects load the external scripts after the inline ones, in document order: a module by import, a classic script by element', () => {
  const source = effectsSource(
    'index.html',
    [{ line: 3, code: 'go()' }],
    [
      { src: '/a.js', module: true },
      { src: '/b.js', module: false },
    ],
  )
  expect(source.indexOf('go()')).toBeLessThan(source.indexOf("'/a.js'"))
  expect(source).toContain(
    "for (const [src, module] of [\n      ['/a.js', true],\n      ['/b.js', false],\n    ])",
  )
  expect(source).toContain('import(/* @vite-ignore */ src)')
  expect(source).toContain("document.createElement('script')")
  expect(source).toContain('.catch(reportError)')
})

test('effects with no external script load none', () => {
  expect(
    effectsSource('index.html', [{ line: 3, code: 'go()' }]),
  ).not.toContain('import(')
})

test('structural CSS keeps a translate the same rule sets with transform apart, so the minifier keeps both', () => {
  const { rules } = parseStylesheet(
    `@media (prefers-reduced-motion: reduce) { .a { opacity: 1; transform: none; translate: none } }`,
    { origin: 'style:0', line: 1 },
  )
  const reasons = new Map(
    rules.flatMap((rule) => rule.declarations).map((d) => [d.id, 'why']),
  )
  const css = structuralCss(rules, reasons, dynamic)
  expect(css).toContain('translate: env(toned-apart, none);')
  const minified = transform({
    filename: 'structural.css',
    code: Buffer.from(css),
    minify: true,
  }).code.toString()
  expect(minified).toContain('transform:none;translate:env(toned-apart,none)')
})
