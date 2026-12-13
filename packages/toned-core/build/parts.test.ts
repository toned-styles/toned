import { describe, expect, it } from 'vitest'

import { createWebRenderer } from '../server/index.ts'
import { defineSystem, defineToken } from '../system/definers.ts'
import type { Variants } from '../types/index.ts'
import { buildStyles } from './index.ts'
import { foldableAtoms } from './parts.ts'

/** The rules that reach one part, a rule it shares read as its own: only
 *  that part's selector from the rule's list, and a rule under a shared
 *  condition class it carries spelled with the part's class. */
function ownRules(
  css: string,
  name: string,
  shared: readonly string[] = [],
): string {
  const members = (list: string) => {
    const out: string[] = []
    let depth = 0
    let start = 0
    for (let at = 0; at < list.length; at++) {
      if (list[at] === '(') depth++
      else if (list[at] === ')') depth--
      else if (list[at] === ',' && depth === 0) {
        out.push(list.slice(start, at))
        start = at + 1
      }
    }
    return [...out, list.slice(start)]
  }
  return css
    .split('\n')
    .map((line) => {
      const [, wraps = '', list = '', rest = ''] =
        /^((?:@[^{]*\{)*)([^{]*)(\{.*)$/.exec(line) ?? []
      // A part is the subject of its own selectors, on its own or under a
      // provider (`:where(.cx) .p.p`, `:where(.cx).p.p`).
      const own = members(list)
        .map((member) =>
          shared.reduce(
            (spelt, group) => spelt.replaceAll(`.${group}`, `.${name}`),
            member,
          ),
        )
        .filter((member) =>
          new RegExp(`(^|[\\s)])\\.${name}\\.${name}(?![\\w-])`).test(member),
        )
      return own.length ? `${wraps}${own.join(',')}${rest}` : ''
    })
    .filter(Boolean)
    .join('\n')
}

const ui = defineSystem({
  id: 'pt',
  tokens: {
    opacity: defineToken({
      values: [0, 0.5, 1],
      resolve: (opacity: number) => ({ opacity }),
    }),
    gap: defineToken({
      values: [0, 4, 12],
      resolve: (gap: number) => ({ gap }),
    }),
  },
})

const card = ui
  .stylesheet({
    Root: { gap: 4 },
    Note: { opacity: 0.5 },
    Label: { opacity: 1, ':hover': { opacity: 0.5 } },
    Badge: { opacity: 0, ':focus': { opacity: 1 } },
  })
  .variants(
    ($: Variants<{ tone: 'quiet' | 'loud' }>) => ({
      [$.tone('loud')]: { Badge: { ':hover': { opacity: 0.5 } } },
    }),
    { defaults: { tone: 'quiet' } },
  )

describe('a subset build compiles each part style its sheets render', () => {
  const full = buildStyles(ui)
  const subset = buildStyles(ui, { subset: { sheets: [card] } })
  const inline = createWebRenderer(ui, { manifest: full.manifest })
  const compiled = createWebRenderer(ui, { manifest: subset.manifest })

  it('writes the style a part would carry inline as class rules, after the atomic classes', () => {
    const label = inline.resolve(card).Label
    expect(Object.keys(label.style).length).toBeGreaterThan(0)
    const parts = subset.manifest.subset?.parts ?? []
    expect(parts.length).toBeGreaterThan(0)
    const [name] = compiled
      .resolve(card)
      .Label.className!.split(' ')
      .filter((c) => c.startsWith('pt--_p'))
    const lines = subset.css.split('\n')
    const rule = lines.findIndex((line) =>
      ownRules(line, name!).includes(`.${name}.${name}{opacity:1}`),
    )
    expect(rule).toBeGreaterThan(
      lines.findIndex((line) => line.includes('.pt--opacity_1{')),
    )
    expect(full.css).not.toContain('.pt--_p')
  })

  it('renders that part with the class instead of an inline style', () => {
    for (const variants of [{}, { tone: 'loud' as const }]) {
      const before = inline.resolve(card, { variants })
      const after = compiled.resolve(card, { variants })
      for (const part of ['Label', 'Badge'] as const) {
        expect(after[part].style).toEqual({})
        const [added] = (after[part].className ?? '')
          .split(' ')
          .filter((name) => !before[part].className?.split(' ').includes(name))
        expect(added).toMatch(/^pt--_p[0-9a-z]+$/)
        expect(ownRules(subset.css, added!)).toContain(`.${added}.${added}{`)
      }
      expect(after.Root).toEqual(before.Root)
    }
  })

  it('names each part by its place in the parts list, so the class stays short', () => {
    const parts = subset.manifest.subset?.parts ?? []
    const names = parts.map((_, i) => `pt--_p${i.toString(36)}`)
    for (const name of names)
      expect(ownRules(subset.css, name)).toContain(`.${name}.${name}{`)
    for (const hash of parts) expect(subset.css).not.toContain(hash)
    const label = compiled.resolve(card).Label.className!.split(' ')
    expect(names).toContain(label.find((c) => c.startsWith('pt--_p')))
  })

  it('keeps inline a style the build never rendered, from atoms an element renders alone', () => {
    const other = ui.stylesheet({
      Label: { gap: 4, ':focus': { opacity: 0.5 } },
    })
    const label = compiled.resolve(other).Label
    expect(label.className ?? '').not.toContain('pt--_p')
    expect(label).toEqual(inline.resolve(other).Label)
  })

  it('refuses a style the build never rendered that needs an atom only parts carry', () => {
    const other = ui.stylesheet({
      Label: { opacity: 1, ':focus': { opacity: 0.5 } },
    })
    expect(subset.css).not.toContain('.pt--opacity_1{')
    expect(() => compiled.resolve(other)).toThrow(
      /pt--opacity_1.*only compiled parts carry/,
    )
  })
})

describe('a compiled part writes its conditions as native CSS', () => {
  const nt = defineSystem({
    id: 'nt',
    tokens: {
      opacity: defineToken({
        values: [0, 0.5, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
      gap: defineToken({
        values: [0, 4, 12],
        resolve: (gap: number) => ({ gap }),
      }),
      bg: defineToken({
        values: ['red', 'blue'],
        resolve: (backgroundColor: string) => ({ backgroundColor }),
        alphaChannel: ['backgroundColor'],
      }),
    },
    conditions: {
      media: { md: 768 },
      states: { on: '[data-on]' },
      contexts: {
        js: { root: '[data-js]' },
        card: {},
        prose: { values: ['faq'] },
      },
    },
  })
  const sheet = nt.stylesheet({
    Root: {
      opacity: 1,
      gap: 4,
      ':hover': { opacity: 0.5 },
      '@md': { gap: 12 },
      '@within js': { opacity: 0, ':on': { opacity: 1 } },
      '@within card': { gap: 0 },
    },
    Faq: { gap: 4, '@within prose=faq': { gap: 12 } },
    Mark: { '::before': { opacity: 0, ':on': { opacity: 1 } } },
    Card: { $context: 'card', gap: 4, opacity: 0, ':on': { opacity: 1 } },
    Wash: { bg: 'red', ':on': { opacity: 1 } },
    Tint: { bg: 'red/50', ':on': { opacity: 1 } },
    Glow: { opacity: 0, ':on': { bg: 'blue' } },
    Fade: { bg: 'red/50', ':on': { bg: 'blue' } },
  })
  const subset = buildStyles(nt, { subset: { sheets: [sheet] } })
  const renderer = createWebRenderer(nt, { manifest: subset.manifest })
  const resolved = renderer.resolve(sheet)
  const part = (
    name: 'Root' | 'Faq' | 'Mark' | 'Card' | 'Wash' | 'Tint' | 'Glow' | 'Fade',
  ) => resolved[name].className!.split(' ').find((c) => c.startsWith('nt--_p'))!
  const rules = (name: string) =>
    ownRules(
      subset.css,
      name,
      Object.values(resolved)
        .map(({ className = '' }) => className.split(' '))
        .find((classes) => classes.includes(name))!
        .filter((c) => c.startsWith('nt--_q')),
    )

  it('writes each condition as a rule after the base declarations, in the order the chain read them', () => {
    const root = part('Root')
    const self = `.${root}.${root}`
    const css = rules(root)
    expect(css).not.toContain('--nt-toned-rule-')
    expect(css).not.toContain('var(--nt-')
    const expected = [
      `${self}{opacity:1;gap:4px}`,
      `@media (hover: hover){${self}:where(:hover){opacity:0.5}}`,
      `@media (min-width: 768px){${self}{gap:12px}}`,
      `${self}:where(:root[data-js]),:where(:root[data-js]) ${self}{opacity:0}`,
      `${self}:where([data-on]):where(:root[data-js]),:where(:root[data-js]) ${self}:where([data-on]){opacity:1}`,
      `${self}:where(.nt--_cx_card),:where(.nt--_cx_card) ${self}{gap:0px}`,
    ]
    let at = -1
    for (const rule of expected) {
      const next = css.indexOf(rule, at + 1)
      expect(next, rule).toBeGreaterThan(at)
      at = next
    }
  })

  it('carries its atoms: the element keeps only its markers, the part class and the conditions it shares', () => {
    const card = part('Card')
    const classes = resolved.Card.className!.split(' ')
    expect(classes.filter((c) => !c.startsWith('nt--_q')).sort()).toEqual(
      ['_', 'nt--_cx_card', card].sort(),
    )
    expect(classes.filter((c) => c.startsWith('nt--_q'))).not.toHaveLength(0)
    expect(resolved.Card.style).toEqual({})
    const self = `.${card}.${card}`
    expect(rules(card)).toContain(`${self}{opacity:0;gap:4px}`)
    expect(rules(card)).toContain(`${self}:where([data-on]){opacity:1}`)
  })

  it('carries an alpha colour as its plain value where nothing sets the alpha', () => {
    const wash = part('Wash')
    expect(rules(wash)).toContain(`.${wash}.${wash}{background-color:red}`)
    const tint = part('Tint')
    expect(rules(tint)).toContain('color-mix(in oklab, red')
  })

  it('writes no rest declaration for a field only a condition sets: the rules below the part decide it, as they did under the inline style', () => {
    expect(subset.css).not.toMatch(/\.nt--_p\w+\.nt--_p\w+\{[^}]*:revert-layer/)
  })

  it("writes a condition's alpha colour as its plain value where nothing sets the alpha", () => {
    const glow = part('Glow')
    expect(rules(glow)).toContain(
      `.${glow}.${glow}:where([data-on]){background-color:blue}`,
    )
    // The base's wash is the base's own: the condition paints blue opaque.
    const fade = part('Fade')
    expect(rules(fade)).toContain(
      `.${fade}.${fade}:where([data-on]){background-color:blue}`,
    )
  })

  it('writes an alpha colour its part washes by a constant once, as that mix', () => {
    const tint = part('Tint')
    const css = rules(tint)
    expect(css).toContain(
      `.${tint}.${tint}{background-color:color-mix(in oklab, red 50%, transparent)`,
    )
    expect(css).not.toContain('rgb(from')
    expect(css).not.toContain('--nt-toned-alpha-background-color')
  })

  it('numbers the parts in the order its sheets render them, so like rules sit together', () => {
    const order = (
      ['Root', 'Faq', 'Mark', 'Card', 'Wash', 'Tint'] as const
    ).map((name) => parseInt(part(name).slice('nt--_p'.length), 36))
    expect(order).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('draws its pseudo element itself: the element carries no channel for it, and no rule reads one', () => {
    const mark = part('Mark')
    const self = `.${mark}.${mark}`
    const css = rules(mark)
    expect(css).not.toContain('--nt-toned-rule-')
    expect(css).not.toContain('--nt-toned-before-')
    let at = -1
    for (const rule of [
      `${self}::before{opacity:0}`,
      `${self}:where([data-on])::before{opacity:1}`,
    ]) {
      const next = css.indexOf(rule, at + 1)
      expect(next, rule).toBeGreaterThan(at)
      at = next
    }
    expect(resolved.Mark.className!.split(' ')).not.toContain(
      'nt--toned-before-opacity',
    )
    expect(subset.css).not.toContain('.nt--toned-before-opacity')
  })

  it('keeps the chain for a condition CSS cannot select natively: a context value answers to its nearest provider', () => {
    const faq = part('Faq')
    expect(rules(faq)).toContain('--nt-toned-rule-')
    expect(resolved.Faq.style).toEqual({})
  })
})

describe('a context any enclosing provider answers is a descendant selector', () => {
  const any = defineSystem({
    id: 'na',
    tokens: {
      opacity: defineToken({
        values: [0, 0.5, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
    },
    conditions: {
      states: { in: '[data-in]' },
      contexts: {
        feats: { states: ['in', 'hover'], values: ['wide'], providers: 'any' },
      },
    },
  })
  const sheet = any.stylesheet({
    Root: {
      opacity: 0,
      '@within feats:in': { opacity: 1 },
      '@within feats:hover': { opacity: 0.5 },
      '@within feats=wide': { opacity: 0.5 },
    },
  })
  const subset = buildStyles(any, { subset: { sheets: [sheet] } })
  const name = createWebRenderer(any, { manifest: subset.manifest })
    .resolve(sheet)
    .Root.className!.split(' ')
    .find((c) => c.startsWith('na--_p'))!
  const self = `.${name}.${name}`

  it('writes the state and the value as the provider selector, the provider included', () => {
    const css = subset.css.slice(subset.css.indexOf(self))
    expect(css).not.toContain('toned-rule-')
    expect(css).toContain(
      `${self}:where(.na--_cx_feats[data-in]),:where(.na--_cx_feats[data-in]) ${self}{opacity:1}`,
    )
    expect(css).toContain(
      `@media (hover: hover){${self}:where(.na--_cx_feats:hover),:where(.na--_cx_feats:hover) ${self}{opacity:0.5}}`,
    )
    expect(css).toContain(
      `${self}:where(.na--_cx_feats_wide),:where(.na--_cx_feats_wide) ${self}{opacity:0.5}`,
    )
  })
})

describe('a part under a context', () => {
  const two = defineSystem({
    id: 'tw',
    tokens: {
      opacity: defineToken({
        values: [0, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
    },
    conditions: {
      contexts: {
        js: { root: '[data-js]' },
        card: {},
      },
    },
  })
  const sheet = two.stylesheet({
    Root: {
      opacity: 0,
      '@within js': { opacity: 1, '@within card': { opacity: 0 } },
    },
  })
  const built = buildStyles(two, { subset: { sheets: [sheet] } })
  const name = createWebRenderer(two, { manifest: built.manifest })
    .resolve(sheet)
    .Root.className!.split(' ')
    .find((c) => c.startsWith('tw--_p'))!
  const self = `.${name}.${name}`

  it('reads its provider through a combinator: a descendant branch inside the part restyles the page on every DOM change', () => {
    expect(built.css).toContain(
      `${self}:where(:root[data-js]),:where(:root[data-js]) ${self}{opacity:1}`,
    )
    expect(built.css).not.toContain(':root[data-js] *')
  })

  it('holds under both of two contexts, the second as the part’s own condition', () => {
    expect(built.css).toContain(
      `${self}:where(.tw--_cx_card,.tw--_cx_card *):where(:root[data-js]),:where(:root[data-js]) ${self}:where(.tw--_cx_card,.tw--_cx_card *){opacity:0}`,
    )
  })
})

describe('the atoms a part can carry', () => {
  it('are classes written as one plain rule that no other selector names', () => {
    const atoms = foldableAtoms(
      '@layer ui {\n.a{opacity:0}.pad_0\\.5{padding:2px;}.b{gap:4px}.b:hover{gap:0}' +
        '.c{gap:1px}.x .c{gap:2px}@media (min-width: 40em){.m{gap:8px}}' +
        '.s{color:red}@media (hover: hover){.s:hover{color:blue}}' +
        '@keyframes k{0%{opacity:0}50.5%{opacity:1}}}',
    )
    expect([...atoms.keys()]).toEqual(['a', 'pad_0.5'])
    expect(atoms.get('pad_0.5')!.body).toBe('padding:2px')
    expect(atoms.get('a')!.order).toBeLessThan(atoms.get('pad_0.5')!.order)
  })
})

describe('a part whose style overrides a shorthand atom', () => {
  const flex = defineSystem({
    id: 'pl',
    tokens: {
      display: defineToken({
        values: ['flex'],
        resolve: (display: string) => ({ display }),
      }),
      alignItems: defineToken({
        values: ['end', 'center'],
        resolve: (alignItems: string) => ({ alignItems }),
      }),
      placeItems: defineToken({
        values: ['center'],
        resolve: (placeItems: string) => ({ placeItems }),
      }),
    },
  })
  const sheet = flex.stylesheet({
    Root: { placeItems: 'center', display: 'flex', alignItems: 'end' },
  } as never)

  it('writes the longhand after the shorthand atom the CSS orders later', () => {
    const subset = buildStyles(flex, { subset: { sheets: [sheet] } })
    const rule = /\.pl--_p\w+\.pl--_p\w+\{([^}]*)\}/.exec(subset.css)![1]!
    const last = (property: string) =>
      rule.split(';').findLastIndex((d) => d.startsWith(`${property}:`))
    expect(last('align-items')).toBeGreaterThan(last('place-items'))
    expect(rule.split(';')[last('align-items')]).toBe('align-items:end')
  })
})

describe('a part whose style sets a vendor-prefixed property', () => {
  const mask = defineSystem({
    id: 'pm',
    tokens: {
      mask: defineToken({
        values: ['fade', 'none'],
        resolve: (mask: string) => {
          const image =
            mask === 'fade' ? 'linear-gradient(#000, transparent)' : 'none'
          return { WebkitMaskImage: image, maskImage: image }
        },
      }),
    },
  })
  const sheet = mask.stylesheet({
    Root: { mask: 'fade', ':hover': { mask: 'none' } },
  } as never)

  it('writes the prefixed property, not a custom property of the same name', () => {
    const subset = buildStyles(mask, { subset: { sheets: [sheet] } })
    expect(subset.css).toContain('-webkit-mask-image:linear-gradient')
    expect(subset.css).not.toContain('--webkit-mask-image')
  })
})

describe('a part whose style sets a property and its prefixed alias', () => {
  const glass = defineSystem({
    id: 'pg',
    tokens: {
      blur: defineToken({
        values: ['soft', 'none'],
        resolve: (blur: string) => {
          const filter = blur === 'soft' ? 'blur(12px)' : 'none'
          return { backdropFilter: filter, WebkitBackdropFilter: filter }
        },
      }),
    },
    conditions: { media: { md: 768 } },
  })
  const sheet = glass.stylesheet({
    Root: { blur: 'soft', '@md': { blur: 'none' } },
  } as never)

  it('writes the prefixed form first, as a minifier that merges the pair expects', () => {
    const css = buildStyles(glass, { subset: { sheets: [sheet] } }).css
    expect(css).toContain('-webkit-backdrop-filter:none;backdrop-filter:none')
    expect(css).not.toContain('backdrop-filter:none;-webkit-backdrop-filter')
  })

  it('writes the prefixed form first in the atoms too', () => {
    const css = buildStyles(glass).css
    expect(css).toContain('-webkit-backdrop-filter:none;backdrop-filter:none')
    expect(css).not.toContain('backdrop-filter:none;-webkit-backdrop-filter')
  })
})

describe('a part whose style sets transform and translate', () => {
  const still = defineSystem({
    id: 'pt',
    tokens: {
      settle: defineToken({
        values: ['moved', 'still'],
        resolve: (settle: string) =>
          settle === 'still'
            ? { transform: 'none', translate: 'none' }
            : { transform: 'rotate(2deg)', translate: '0 8px' },
      }),
    },
    conditions: { media: { md: 768 } },
  })
  const sheet = still.stylesheet({
    Root: { settle: 'moved', '@md': { settle: 'still' } },
  } as never)

  it('keeps translate in an env() fallback, which the minifier does not fold into transform', () => {
    const css = buildStyles(still, { subset: { sheets: [sheet] } }).css
    expect(css).toContain('transform:none;translate:env(toned-apart, none)')
    expect(css).toContain(
      'transform:rotate(2deg);translate:env(toned-apart, 0 8px)',
    )
  })

  it('in the atoms too', () => {
    const css = buildStyles(still).css
    expect(css).toContain('transform:none;translate:env(toned-apart, none)')
  })
})

describe('parts that share a condition', () => {
  const sh = defineSystem({
    id: 'sh',
    tokens: {
      opacity: defineToken({
        values: [0, 0.5, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
      gap: defineToken({
        values: [0, 4, 12],
        resolve: (gap: number) => ({ gap }),
      }),
    },
    conditions: {
      media: { md: 768 },
      states: { on: '[data-on]', off: '[data-off]' },
    },
  })
  const sheet = sh.stylesheet({
    A: { gap: 0, opacity: 0, ':on': { opacity: 1 }, '@md': { gap: 12 } },
    B: { gap: 4, opacity: 0, ':on': { opacity: 1 }, '@md': { gap: 12 } },
    C: { gap: 12, ':on': { opacity: 1 }, ':off': { opacity: 0.5 } },
    D: { gap: 0, ':off': { opacity: 0.5 }, ':on': { opacity: 1 } },
  })
  const subset = buildStyles(sh, { subset: { sheets: [sheet] } })
  const resolved = createWebRenderer(sh, { manifest: subset.manifest }).resolve(
    sheet,
  )
  const classes = (name: 'A' | 'B' | 'C' | 'D') =>
    resolved[name].className!.split(' ')
  const part = (name: 'A' | 'B' | 'C' | 'D') =>
    classes(name).find((c) => c.startsWith('sh--_p'))!
  const shared = (...names: ('A' | 'B' | 'C' | 'D')[]) =>
    classes(names[0]!).filter(
      (c) =>
        c.startsWith('sh--_q') &&
        names.every((name) => classes(name).includes(c)),
    )
  const lines = subset.css.split('\n')
  /** The rule for a condition that reaches this part: one naming its own
   *  class or a shared class it carries. */
  const ruleOf = (name: 'A' | 'B' | 'C' | 'D', condition: string) =>
    lines.findIndex(
      (line) =>
        line.includes(condition) &&
        classes(name).some(
          (c) =>
            /^sh--_[pq]/.test(c) && new RegExp(`\\.${c}[,.):{]`).test(line),
        ),
    )

  it('writes a condition they share once, under one class every sharing part carries, with the specificity each part has alone', () => {
    const [on] = shared('A', 'B', 'C')
    const md = shared('A', 'B').find((c) => !classes('C').includes(c))
    expect(on).toBeDefined()
    expect(md).toBeDefined()
    expect(on).not.toBe(md)
    // One doubled class, as a part's own rule has: the rule names it, not
    // every part, so its selector stays as short with a hundred parts as with one.
    expect(lines).toContain(`.${on}.${on}:where([data-on]){opacity:1}`)
    expect(lines).toContain(`@media (min-width: 768px){.${md}.${md}{gap:12px}}`)
    expect(classes('D')).not.toContain(on)
    expect(classes('C')).not.toContain(md)
    expect(subset.css).not.toContain(':is(')
    expect(
      lines.filter((line) => line.includes('[data-on]){opacity:1}')),
    ).toHaveLength(2)
  })

  it('names a condition only one part has by that part', () => {
    const d = part('D')
    expect(subset.css).toContain(`.${d}.${d}:where([data-on]){opacity:1}`)
  })

  it('keeps each part’s rules in its own order, after its base rule', () => {
    for (const name of ['A', 'B', 'C', 'D'] as const) {
      const id = part(name)
      const base = lines.findIndex((line) => line.startsWith(`.${id}.${id}{`))
      expect(base, name).toBeGreaterThanOrEqual(0)
      expect(ruleOf(name, '[data-on]'), name).toBeGreaterThan(base)
    }
    expect(ruleOf('C', '[data-on]')).toBeLessThan(ruleOf('C', '[data-off]'))
    expect(ruleOf('D', '[data-off]')).toBeLessThan(ruleOf('D', '[data-on]'))
  })
})

describe('a part whose own condition comes before a shared one', () => {
  const sh = defineSystem({
    id: 'so',
    tokens: {
      opacity: defineToken({
        values: [0, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
      gap: defineToken({
        values: [0, 4, 12],
        resolve: (gap: number) => ({ gap }),
      }),
    },
    conditions: {
      media: { md: 768 },
      states: { on: '[data-on]', off: '[data-off]' },
    },
  })
  const sheet = sh.stylesheet({
    A: { gap: 0, ':on': { opacity: 1 }, '@md': { gap: 12 } },
    E: {
      gap: 0,
      ':off': { gap: 4 },
      ':on': { opacity: 1 },
      '@md': { gap: 12 },
    },
  })
  const subset = buildStyles(sh, { subset: { sheets: [sheet] } })
  const resolved = createWebRenderer(sh, { manifest: subset.manifest }).resolve(
    sheet,
  )
  const classes = (name: 'A' | 'E') => resolved[name].className!.split(' ')
  const lines = subset.css.split('\n')
  const ruleOf = (name: 'A' | 'E', condition: string) =>
    lines.findIndex(
      (line) =>
        line.includes(condition) &&
        classes(name).some(
          (c) =>
            /^so--_[pq]/.test(c) && new RegExp(`\\.${c}[,.):{]`).test(line),
        ),
    )

  it('shares a later condition that sets none of the properties its own one sets', () => {
    expect(
      lines.filter((line) => line.includes('[data-on]){opacity:1}')),
    ).toHaveLength(1)
    expect(ruleOf('E', '[data-on]')).toBe(ruleOf('A', '[data-on]'))
  })

  it('keeps a later condition that sets the same property after its own one', () => {
    expect(ruleOf('E', '{gap:12px}')).toBeGreaterThan(ruleOf('E', '[data-off]'))
  })
})

describe('a part whose every rule is shared', () => {
  const bare = defineSystem({
    id: 'br',
    tokens: {
      opacity: defineToken({
        values: [0, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
    },
  })
  const sheet = bare.stylesheet({
    A: { opacity: 1, '::before': { opacity: 0 } },
    B: { '::before': { opacity: 0 } },
  })
  const subset = buildStyles(bare, { subset: { sheets: [sheet] } })
  const resolved = createWebRenderer(bare, {
    manifest: subset.manifest,
  }).resolve(sheet)

  it('leaves its own class off the element: no rule names it', () => {
    const classes = resolved.B.className!.split(' ')
    expect(classes.some((c) => c.startsWith('br--_q'))).toBe(true)
    for (const name of classes.filter((c) => c.startsWith('br--')))
      expect(subset.css, name).toContain(`.${name}`)
    expect(resolved.A.className).toMatch(/br--_p\w+/)
  })
})

describe('a sheet whose variant axes each restyle their own part', () => {
  const steps = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const
  type Step = (typeof steps)[number]
  const grid = ui
    .stylesheet({
      Root: { gap: 0 },
      Note: { opacity: 0 },
      Label: { opacity: 0 },
    })
    .variants(
      ($: Variants<{ a: Step; b: Step; c: Step }>) => ({
        ...Object.fromEntries(
          steps.map((step) => [
            $.a(step),
            { Root: { ':hover': { gap: step === '0' ? 4 : 12 } } } as const,
          ]),
        ),
        ...Object.fromEntries(
          steps.map((step) => [
            $.b(step),
            {
              Note: { ':hover': { opacity: step === '0' ? 0.5 : 1 } },
            } as const,
          ]),
        ),
        ...Object.fromEntries(
          steps.map((step) => [
            $.c(step),
            {
              Label: { ':hover': { opacity: step === '0' ? 0.5 : 1 } },
            } as const,
          ]),
        ),
      }),
      { defaults: { a: '0', b: '0', c: '0' } },
    )
  const subset = buildStyles(ui, { subset: { sheets: [grid] } })
  const compiled = createWebRenderer(ui, { manifest: subset.manifest })

  // 11 x 11 x 11 combinations outnumber the cap, but each part reads one
  // axis: eleven styles a part, compiled whatever the others hold.
  it('compiles every combination: a part counts only the axes that restyle it', () => {
    for (const variants of [
      {},
      { a: '9', b: '3', c: '7' },
      { b: '0', c: '9' },
    ] as const) {
      const resolved = compiled.resolve(grid, { variants })
      for (const part of ['Root', 'Note', 'Label'] as const) {
        expect(resolved[part].style).toEqual({})
        expect(resolved[part].className).toMatch(/pt--_p[0-9a-z]+/)
      }
    }
  })
})
