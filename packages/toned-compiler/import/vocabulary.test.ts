import { expect, test } from 'vitest'

import {
  buildVocabulary,
  classify,
  composedType,
  declaredProperties,
  rolesByRule,
  type Use,
} from './vocabulary.ts'

let id = 0
const decl = (property: string, value: string, rule = 0): Use => ({
  id: id++,
  property,
  value,
  rule,
})

const root = new Map([
  ['--ink', '#1e1b19'],
  ['--paper', '#f6f1ea'],
  ['--gut', 'clamp(1.25rem, 1rem + 1vw, 2.5rem)'],
  ['--wrap', '1280px'],
  ['--ease', 'cubic-bezier(.2,.7,.1,1)'],
  ['--sans', '"Instrument Sans", system-ui, sans-serif'],
])
const uses: Use[] = [
  decl('color', '#1e1b19'),
  decl('color', '#1f1c1a'), // ΔE < 2 from ink
  decl('backgroundColor', 'rgba(30,27,25,.12)'),
  decl('backgroundColor', '#f6f1ea'),
  decl('backgroundColor', '#c0392b'),
  decl('borderColor', '#c0392b'),
  decl('padding', '17px'), // 16px step 4 within 2px
  decl('padding', '0 clamp(1.25rem, 1rem + 1vw, 2.5rem)'),
  decl('gap', '23px'), // 24px within, but 23 is 1px off
  decl('gap', '13px'), // 12 or 14: 1px
  decl('maxWidth', '1280px'),
  decl('borderRadius', '12px'),
  decl('borderRadius', '13px'),
  decl('borderRadius', '999px'),
  decl('boxShadow', '0 10px 30px -10px rgba(0,0,0,.3)'),
  decl('boxShadow', '0 11px 30px -10px rgba(0,0,0,.32)'),
  decl('transition', 'opacity .4s cubic-bezier(.2,.7,.1,1)'),
  decl('transition', 'opacity 420ms cubic-bezier(.2,.7,.1,1)'),
  decl('transition', 'transform .9s ease'),
  decl('fontSize', '2rem', 1),
  decl('lineHeight', '1.1', 1),
  decl('fontFamily', '"Instrument Sans", system-ui, sans-serif', 1),
  decl('lineHeight', '1.4', 2),
  decl('marginTop', '8px'),
  decl('display', 'grid'),
  decl('display', 'contents'),
  decl('backdropFilter', 'blur(18px) saturate(1.4)'),
]
const vocab = buildVocabulary(uses, root)

test('clusters each kind into the fewest tokens within tolerance', () => {
  expect(vocab.colors).toEqual({
    ink: '#1e1b19',
    paper: '#f6f1ea',
    'tone-1': '#c0392b',
  })
  expect(vocab.alphas).toEqual([10])
  expect(vocab.fluid).toEqual({ gut: 'clamp(1.25rem, 1rem + 1vw, 2.5rem)' })
  expect(vocab.widths).toEqual({ wrap: '1280px' })
  expect(vocab.radii).toEqual({ r12: '12px' })
  expect(Object.keys(vocab.shadows)).toEqual(['shadow-1'])
  expect(vocab.durations).toEqual({ base: 400, d900: 900 })
  expect(vocab.ease).toBe('cubic-bezier(.2,.7,.1,1)')
  expect(vocab.fonts).toEqual({
    sans: '"Instrument Sans", system-ui, sans-serif',
  })
  expect(vocab.type).toEqual({
    'type-1': {
      fontFamily: '"Instrument Sans", system-ui, sans-serif',
      fontSize: '2rem',
      lineHeight: '1.1',
    },
  })
  expect(vocab.materials).toEqual({ 'material-1': 'blur(18px) saturate(1.4)' })
})

test('every declaration gets a token or a reason', () => {
  const roles = rolesByRule(uses, vocab)
  const out = uses.map((u) => {
    const o = classify(u, vocab, roles)
    return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
  })
  expect(out).toEqual([
    'textColor=ink',
    'textColor=ink',
    'bgColor=ink/10',
    'bgColor=paper',
    'bgColor=tone-1',
    'borderColor=tone-1',
    'padding=4',
    'paddingY + paddingX=0 gut',
    'gap=6',
    'gap=3',
    'contentWidth=wrap',
    'radius=r12',
    'radius=r12',
    'radius=full',
    'elevation=shadow-1',
    'elevation=shadow-1',
    'transition=opacity',
    'transition=opacity',
    'transition=transform-2',
    'typeRole=type-1',
    'typeRole=type-1',
    'typeRole=type-1',
    'raw: its rule has no measurable font size, so no type role',
    'marginTop=2',
    'display=grid',
    'display=contents',
    'material=material-1',
  ])
})

test('against a given vocabulary, values outside tolerance are drift', () => {
  const roles = rolesByRule([], vocab)
  const drift = classify(decl('color', '#3366ff'), vocab, roles)
  expect(drift.kind).toBe('raw')
  expect(drift.kind === 'raw' && drift.reason).toMatch(
    /^colour #3366ff is outside tolerance; nearest \S+ at [\d.]+ ΔE$/,
  )
  expect(classify(decl('padding', '52px'), vocab, roles)).toEqual({
    kind: 'raw',
    reason: 'length 52px is outside tolerance; nearest 12 at 4px',
  })
})

test('a 3- or 4-value padding is named side by side', () => {
  const roles = new Map<number, string | undefined>()
  const name = (value: string) => {
    const o = classify(decl('padding', value), vocab, roles)
    return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
  }
  expect(name('0 0 64px')).toBe('paddingTop + paddingBottom + paddingX=0 16 0')
  expect(name('10px 14px 10px 10px')).toBe(
    'paddingY + paddingRight + paddingLeft=2.5 3 2.5',
  )
  expect(name('10px 13px 50% 10px')).toMatch(/^raw: 50% is not a step/)
})

test('a margin is a step, negative for an overlap, sides named like padding', () => {
  const roles = new Map<number, string | undefined>()
  const name = (property: string, value: string) => {
    const o = classify(decl(property, value), vocab, roles)
    return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
  }
  expect(name('margin', '0')).toBe('margin=0')
  expect(name('marginTop', '28px')).toBe('marginTop=7')
  expect(name('marginLeft', '-8px')).toBe('marginLeft=-2')
  expect(name('marginInline', 'auto')).toBe('marginX=auto')
  expect(name('margin', '0 auto')).toBe('marginY + marginX=0 auto')
  expect(name('margin', '32px 0 0')).toBe(
    'marginTop + marginBottom + marginX=8 0 0',
  )
  expect(name('margin', '-15px 0 0 -15px')).toBe(
    'marginTop + marginBottom + marginRight + marginLeft=-4 0 0 -4',
  )
  expect(name('marginTop', '-200px')).toMatch(/^raw: /)
})

test('a property with no site token is declared with the values the page uses', () => {
  const page: Use[] = [
    decl('translate', '0 -4px'),
    decl('translate', '0  -4px'),
    { ...decl('translate', 'calc(var(--p) * 2px)'), runtime: ['--p'] },
    decl('strokeLinecap', 'round'),
    decl('marginTop', '4px'),
    decl('--tint', 'red'),
    decl('opacity', '.5'),
    decl('animation', 'spin 2s linear infinite'),
  ]
  const roles = rolesByRule(page, vocab)
  const properties = declaredProperties(page, vocab, roles)
  expect(properties).toEqual({
    translate: ['0 -4px', 'calc(var(--p) * 2px)'],
    strokeLinecap: ['round'],
  })
  const named = { ...vocab, properties }
  expect(classify(page[2]!, named, roles)).toEqual({
    kind: 'token',
    prop: 'translate',
    token: 'calc(var(--p) * 2px)',
  })
  expect(classify(decl('translate', '0 -5px'), named, roles)).toEqual({
    kind: 'raw',
    reason: 'no site token for translate',
  })
})

const nameIn = (v: typeof vocab) => (property: string, value: string) => {
  const o = classify(decl(property, value), v, new Map())
  return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
}

test('exact: zero tolerance keeps every value, adding the steps the scale lacks', () => {
  const page = [
    decl('gap', '14px'),
    decl('gap', '16px'),
    decl('width', '1px'),
    decl('marginLeft', '-15px'),
    decl('padding', '0 0 54px'),
    decl('color', '#1e1b19'),
    decl('color', '#1f1c1a'),
  ]
  const exact = buildVocabulary(page, root, {
    color: 0,
    length: 0,
    duration: 0,
  })
  expect(exact.steps).toEqual([-3.75, 0.25, 3.5, 13.5])
  const name = nameIn(exact)
  expect(name('gap', '14px')).toBe('gap=3.5')
  expect(name('gap', '16px')).toBe('gap=4')
  expect(name('width', '1px')).toBe('width=0.25')
  expect(name('marginLeft', '-15px')).toBe('marginLeft=-3.75')
  expect(name('padding', '0 0 54px')).toBe(
    'paddingTop + paddingBottom + paddingX=0 13.5 0',
  )
  expect(name('color', '#1e1b19')).toBe('textColor=ink')
  expect(name('color', '#1f1c1a')).toMatch(/^textColor=tone-\d+$/)
  expect(name('gap', '15px')).toMatch(/^raw: length 15px is outside tolerance/)
})

test('exact: a wash keeps its own alpha, not the nearest 5% step', () => {
  const page = [
    decl('color', '#1e1b19'),
    decl('backgroundColor', 'rgba(30,27,25,.12)'),
    decl('borderColor', 'rgba(30,27,25,.075)'),
  ]
  const exact = buildVocabulary(page, root, {
    color: 0,
    length: 0,
    duration: 0,
  })
  expect(exact.alphas).toEqual([7.5, 12])
  const name = nameIn(exact)
  expect(name('backgroundColor', 'rgba(30,27,25,.12)')).toBe('bgColor=ink/12')
  expect(buildVocabulary(page, root).alphas).toEqual([10])
})

test('a length no step is near becomes a brand step at the default tolerance', () => {
  const v = buildVocabulary([decl('gap', '52px'), decl('gap', '14px')], root)
  expect(v.steps).toEqual([13])
  expect(nameIn(v)('gap', '52px')).toBe('gap=13')
  expect(nameIn(v)('gap', '14px')).toMatch(/^gap=(3|4)$/)
})

test('exact: values a rounding would merge keep their own names', () => {
  const v = buildVocabulary(
    [decl('borderRadius', '2px'), decl('borderRadius', '2.5px')],
    root,
    { color: 0, length: 0, duration: 0 },
  )
  expect(v.radii).toEqual({ r2: '2px', 'r2.5': '2.5px' })
})

test('exact: 50% and 999px keep their own radii; only the full value is full', () => {
  const page = [
    decl('borderRadius', '50%'),
    decl('borderRadius', '999px'),
    decl('borderRadius', '9999px'),
    decl('borderRadius', '12px 50% 0 0'),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.radii).toEqual({ r12: '12px', r999: '999px', 'r50%': '50%' })
  const name = nameIn(v)
  expect(name('borderRadius', '50%')).toBe('radius=r50%')
  expect(name('borderRadius', '999px')).toBe('radius=r999')
  expect(name('borderRadius', '9999px')).toBe('radius=full')
  expect(name('borderRadius', '12px 50% 0 0')).toBe(
    'radiusTopLeft + radiusTopRight + radiusBottomRight + radiusBottomLeft=r12 r50% none none',
  )
  expect(nameIn(buildVocabulary(page, root))('borderRadius', '50%')).toBe(
    'radius=full',
  )
})

test('paint keywords are tokens; gradients and images are named brand backgrounds', () => {
  const glow = 'radial-gradient(closest-side, #fff, transparent) no-repeat'
  const page = [
    decl('fill', 'none'),
    decl('stroke', 'currentColor'),
    decl('backgroundColor', 'transparent'),
    decl('background', glow),
    decl('backgroundImage', 'url(/a.jpg)'),
    decl('background', glow),
    decl('fill', 'url(#tmpg)'),
    decl('background', 'none'),
    decl('backdropFilter', 'none'),
  ]
  const v = buildVocabulary(page, root)
  expect(v.backgrounds).toEqual({ 'bg-1': glow, 'bg-2': 'url(/a.jpg)' })
  const roles = rolesByRule(page, v)
  expect(page.map((u) => nameIn(v)(u.property, u.value))).toEqual([
    'svgFill=none',
    'svgStroke=currentColor',
    'bgColor=transparent',
    'bg=bg-1',
    'bgImage=bg-2',
    'bg=bg-1',
    'raw: no site token for fill',
    'bg=none',
    'material=none',
  ])
  expect(declaredProperties(page, v, roles)).toEqual({ fill: ['url(#tmpg)'] })
})

test('a background shorthand that sets layers but no image is a named brand background', () => {
  const page = [
    decl('background', 'center / contain no-repeat'),
    decl('background', 'rgba(250,248,245,.8) center / 16px no-repeat'),
    decl('background', 'transparent center / 16px no-repeat'),
    decl('background', '#fff'),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.backgrounds).toEqual({
    'bg-1': 'center / contain no-repeat',
    'bg-2': 'rgba(250,248,245,.8) center / 16px no-repeat',
    'bg-3': 'transparent center / 16px no-repeat',
  })
  expect(page.slice(0, 3).map((u) => nameIn(v)(u.property, u.value))).toEqual([
    'bg=bg-1',
    'bg=bg-2',
    'bg=bg-3',
  ])
  expect(nameIn(v)('background', '#fff')).toMatch(/^bgColor=/)
})

test('a transition no site group fits becomes a named brand transition, exact per layer', () => {
  const page = [
    decl(
      'transition',
      'opacity .6s cubic-bezier(.2,.7,.1,1), translate .8s ease .1s',
    ),
    decl(
      'transition',
      'opacity .6s cubic-bezier(.2,.7,.1,1),translate .8s ease .1s',
    ),
    decl('transition', 'opacity .3s ease'),
    decl('transition', 'opacity .4s cubic-bezier(.2,.7,.1,1)'),
    decl('transition', 'none'),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.transitions).toEqual({
    'opacity-translate': [
      { property: 'opacity', duration: 600 },
      { property: 'translate', duration: 800, easing: 'ease', delay: 100 },
    ],
    'opacity-2': [{ property: 'opacity', duration: 300, easing: 'ease' }],
  })
  expect(page.map((u) => nameIn(v)(u.property, u.value))).toEqual([
    'transition=opacity-translate',
    'transition=opacity-translate',
    'transition=opacity-2',
    expect.stringMatching(/^transition=opacity(\/.+)?$/),
    'transition=none',
  ])
})

test('alignment, layers, inherit, corners, per-axis gaps and rules are tokens', () => {
  const page = [
    decl('alignItems', 'end'),
    decl('justifySelf', 'start'),
    decl('display', 'contents'),
    decl('zIndex', '-1'),
    decl('zIndex', '60'),
    decl('color', 'inherit'),
    decl('borderRadius', 'inherit'),
    decl('font', 'inherit'),
    decl('borderRadius', '0 3px 3px 0'),
    decl('borderRadius', '10px 10px 0 0'),
    decl('gap', '8px 28px'),
    decl('paddingBlock', '12px 40px'),
    decl('border', '2px solid #1e1b19'),
    decl('borderTop', '1.5px dashed rgba(30,27,25,.2)'),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.rules).toEqual({ px2: '2px solid', 'dashed-px1.5': '1.5px dashed' })
  const roles = rolesByRule(page, v)
  expect(
    page.map((u) => {
      const o = classify(u, v, roles)
      return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
    }),
  ).toEqual([
    'alignItems=end',
    'justifySelf=start',
    'display=contents',
    'zIndex=-1',
    'zIndex=60',
    'textColor=inherit',
    'radius=inherit',
    'typeRole=inherit',
    'radiusTopLeft + radiusTopRight + radiusBottomRight + radiusBottomLeft=none r3 r3 none',
    'radiusTopLeft + radiusTopRight + radiusBottomRight + radiusBottomLeft=r10 r10 none none',
    'rowGap + columnGap=2 7',
    'paddingTop + paddingBottom=3 10',
    'borderWidth + borderColor=px2 ink',
    'borderTopWidth + borderTopColor=dashed-px1.5 ink/20',
  ])
})

test('lengths no step can say become brand sizes; size props take intrinsic keywords', () => {
  const page = [
    decl('height', '100svh'),
    decl('width', '72%'),
    decl('maxWidth', 'calc(100% - 76px)'),
    decl('height', 'min(660px, calc(100dvh - 20px))'),
    decl('paddingTop', 'calc(64px + 16px)'),
    decl('maxWidth', '46ch'),
    decl('marginInline', '-4%'),
    decl('width', 'max-content'),
    decl('maxHeight', 'none'),
    decl('inset', '30px 0 18px'),
    decl('paddingBlock', '12px 50%'),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.sizes).toEqual([
    '-4%',
    '100svh',
    '46ch',
    '50%',
    '72%',
    'calc(100% - 76px)',
    'calc(64px + 16px)',
    'min(660px, calc(100dvh - 20px))',
  ])
  const roles = rolesByRule(page, v)
  expect(
    page.map((u) => {
      const o = classify(u, v, roles)
      return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
    }),
  ).toEqual([
    'height=100svh',
    'width=72%',
    'maxWidth=calc(100% - 76px)',
    'height=min(660px, calc(100dvh - 20px))',
    'paddingTop=calc(64px + 16px)',
    'maxWidth=46ch',
    'marginX=-4%',
    'width=max-content',
    'maxHeight=none',
    'inset=30px 0 18px',
    'paddingTop + paddingBottom=3 50%',
  ])
})

test("an em length stays em: it scales with the element's font, not the root", () => {
  // `32em` under an 18px font is 576px; read at the root's 16px it became 512.
  const page = [
    decl('maxWidth', '32em'),
    decl('paddingBottom', '.22em'),
    decl('marginBottom', '1.5em'),
    decl('paddingTop', '1rem'),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.sizes).toEqual(['.22em', '1.5em', '32em'])
  const roles = rolesByRule(page, v)
  expect(
    page.map((u) => {
      const o = classify(u, v, roles)
      return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
    }),
  ).toEqual([
    'maxWidth=32em',
    'paddingBottom=.22em',
    'marginBottom=1.5em',
    'paddingTop=4',
  ])
})

test('an em font size is a type role as written, ordered as if at the root', () => {
  const page = [decl('fontSize', '.42em', 1), decl('fontSize', '2rem', 2)]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(Object.values(v.type).map((role) => role.fontSize)).toEqual([
    '2rem',
    '.42em',
  ])
  const roles = rolesByRule(page, v)
  const o = classify(page[0]!, v, roles)
  expect(o.kind === 'token' && `${o.prop}=${o.token}`).toBe('typeRole=type-2')
})

test('font: inherit under a size keeps inheriting the family, weight and line height', () => {
  // A button's own font is the UA's; `font: inherit` resets every longhand
  // to the parent's, and the rule's size then overrides just the size.
  const page = [
    decl('font', 'inherit', 1),
    decl('fontSize', '14px', 1),
    decl('font', 'inherit', 2),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(Object.values(v.type)).toEqual([{ font: 'inherit', fontSize: '14px' }])
  expect(Object.keys(Object.values(v.type)[0]!)[0]).toBe('font')
  const roles = rolesByRule(page, v)
  expect(
    page.map((u) => {
      const o = classify(u, v, roles)
      return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
    }),
  ).toEqual(['typeRole=type-1', 'typeRole=type-1', 'typeRole=inherit'])
})

test('a font shorthand after font: inherit on one element sets every longhand again', () => {
  // `button { font: inherit }` then `.x button { font: 500 14.5px/1 Inter }`:
  // the later shorthand resets the weight too, so the composed role keeps no
  // `font: inherit` that would override the weight the part writes.
  const uses = [
    decl('font', 'inherit', 1),
    decl('font', '500 14.5px/1 Inter, sans-serif', 2),
  ]
  expect(composedType(uses)).toEqual({
    fontSize: '14.5px',
    lineHeight: '1',
    fontFamily: 'Inter, sans-serif',
  })
})

test('a value a script drives extends its site token; a staggered transition is a brand transition', () => {
  const driven = (property: string, value: string, runtime: string[]) => ({
    ...decl(property, value),
    runtime,
  })
  const page = [
    driven('opacity', 'calc(1 - var(--p) * 1.6)', ['--p']),
    driven('color', 'var(--deep, #1e1b19)', ['--deep']),
    driven('background', 'var(--c)', ['--c']),
    driven(
      'background',
      'radial-gradient(400px circle at var(--mx, 50%) var(--my, 0%), #fff, transparent 45%)',
      ['--mx', '--my'],
    ),
    driven('width', 'calc(var(--v) * 100%)', ['--v']),
    driven('padding', '0 0 0 max(24px, (100vw - var(--wrap)) / 2)', ['--wrap']),
    driven('left', 'calc(var(--x) * 1%)', ['--x']),
    driven('transition', 'opacity .6s ease calc(.3s + var(--i) * .055s)', [
      '--i',
    ]),
    driven('fontSize', 'calc(var(--s) * 1px)', ['--s']),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.values).toEqual({
    opacity: ['calc(1 - var(--p) * 1.6)'],
    textColor: ['var(--deep, #1e1b19)'],
    bg: ['var(--c)'],
  })
  expect(v.sizes).toEqual([
    'calc(var(--v) * 100%)',
    'calc(var(--x) * 1%)',
    'max(24px, (100vw - var(--wrap)) / 2)',
  ])
  expect(v.transitions).toEqual({
    'opacity-2': [
      {
        property: 'opacity',
        duration: 600,
        easing: 'ease',
        delay: 'calc(.3s + var(--i) * .055s)',
      },
    ],
  })
  const roles = rolesByRule(page, v)
  expect(
    page.map((u) => {
      const o = classify(u, v, roles)
      return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
    }),
  ).toEqual([
    'opacity=calc(1 - var(--p) * 1.6)',
    'textColor=var(--deep, #1e1b19)',
    'bg=var(--c)',
    'bg=bg-1',
    'width=calc(var(--v) * 100%)',
    'paddingY + paddingRight + paddingLeft=0 0 max(24px, (100vw - var(--wrap)) / 2)',
    'left=calc(var(--x) * 1%)',
    'transition=opacity-2',
    'raw: reads a runtime variable (--s)',
  ])
})

test('offsets take negative steps; a keyword or radius the site lacks is a brand value; free props pass runtime reads', () => {
  const page = [
    decl('right', '-40px'),
    decl('top', '-7px'),
    decl('top', '50%'),
    decl('alignItems', 'first baseline'),
    decl('fontStyle', 'normal'),
    decl('fontStyle', 'italic'),
    decl('flex', '1 1 100%'),
    decl('borderRadius', '50% 50% 50% 50% / 60% 60% 40% 40%'),
    { ...decl('objectPosition', 'var(--pos)'), runtime: ['--pos'] },
    { ...decl('aspectRatio', 'var(--ar)'), runtime: ['--ar'] },
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.steps).toEqual([-1.75])
  expect(v.sizes).toEqual(['50%'])
  expect(v.values).toEqual({
    flex: ['1 1 100%'],
    radius: ['50% 50% 50% 50% / 60% 60% 40% 40%'],
  })
  const roles = rolesByRule(page, v)
  expect(
    page.map((u) => {
      const o = classify(u, v, roles)
      return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
    }),
  ).toEqual([
    'right=-10',
    'top=-1.75',
    'top=50%',
    'alignItems=first baseline',
    'fontStyle=normal',
    'fontStyle=italic',
    'flex=1 1 100%',
    'radius=50% 50% 50% 50% / 60% 60% 40% 40%',
    'objectPosition=var(--pos)',
    'aspectRatio=var(--ar)',
  ])
})

test('a border width alone is a width-only brand rule; the part keeps its style', () => {
  const page = [
    decl('border', '4px solid #1e1b19'),
    decl('borderWidth', '3px'),
    decl('borderTopWidth', '1px'),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(v.rules).toEqual({
    px4: '4px solid',
    'width-px3': '3px',
    'width-px1': '1px',
  })
  const roles = rolesByRule(page, v)
  expect(
    page.map((u) => {
      const o = classify(u, v, roles)
      return o.kind === 'token' ? `${o.prop}=${o.token}` : `raw: ${o.reason}`
    }),
  ).toEqual([
    'borderWidth + borderColor=px4 ink',
    'borderWidth=width-px3',
    'borderTopWidth=width-px1',
  ])
})

test('animation longhands are read with the animation they shape, never declared; a range is the range token', () => {
  const page = [
    decl('animationName', 'hero-out'),
    decl('animationTimeline', 'scroll(root)'),
    decl('animationFillMode', 'both'),
    decl('animationTimingFunction', 'linear'),
    decl('animationRange', '0 60vh'),
    decl('animationPlayState', 'paused'),
  ]
  const v = buildVocabulary(page, root)
  const roles = rolesByRule(page, v)
  const longhand =
    'raw: an animation longhand, read with the animation it shapes'
  expect(page.map((u) => nameIn(v)(u.property, u.value))).toEqual([
    longhand,
    longhand,
    longhand,
    longhand,
    'range=0 60vh',
    'raw: no site token for animationPlayState',
  ])
  expect(declaredProperties(page, v, roles)).toEqual({
    animationPlayState: ['paused'],
  })
})

test('a range that reads a runtime variable is still the range token: it takes any string', () => {
  const use = {
    ...decl('animationRange', 'calc(var(--i) * 1.1svh) 8svh'),
    runtime: ['--i'],
  }
  const outcome = classify(use, buildVocabulary([use], root), new Map())
  expect(outcome).toEqual({
    kind: 'token',
    prop: 'range',
    token: 'calc(var(--i) * 1.1svh) 8svh',
  })
})

test('an animation delay or duration the page writes is a literal value of the delay or duration token', () => {
  const page = [
    decl('animationDelay', '.12s'),
    decl('animationDelay', 'var(--d)'),
    decl('animationDuration', '2.4s'),
  ]
  const v = buildVocabulary(page, root)
  expect(v.values).toMatchObject({
    delay: ['.12s', 'var(--d)'],
    duration: ['2.4s'],
  })
  expect(page.map((u) => nameIn(v)(u.property, u.value))).toEqual([
    'delay=.12s',
    'delay=var(--d)',
    'duration=2.4s',
  ])
  expect(declaredProperties(page, v, rolesByRule(page, v))).toEqual({})
})

test('a shadow that reads a runtime variable is a shadow token of its own, as written', () => {
  const ring =
    '0 0 0 1px rgba(30,27,25,.14) inset, 0 0 0 4px var(--paper), 0 0 0 5px transparent'
  const runtime: Use[] = [
    decl('boxShadow', '0 10px 30px -10px rgba(0,0,0,.3)'),
    { ...decl('boxShadow', ring), runtime: ['--paper'] },
    { ...decl('boxShadow', ring), runtime: ['--paper'] },
  ]
  const own = buildVocabulary(runtime, new Map())
  expect(Object.values(own.shadows)).toEqual([
    '0 10px 30px -10px rgba(0,0,0,.3)',
    ring,
  ])
  const roles = rolesByRule(runtime, own)
  expect(runtime.map((use) => classify(use, own, roles))).toEqual([
    { kind: 'token', prop: 'elevation', token: 'shadow-1' },
    { kind: 'token', prop: 'elevation', token: 'shadow-2' },
    { kind: 'token', prop: 'elevation', token: 'shadow-2' },
  ])
})

test('an exact import keeps shadows whose alphas differ apart', () => {
  const page = [
    decl('boxShadow', 'inset 0 0 0 1px rgba(30,27,25,.16)'),
    decl('boxShadow', 'inset 0 0 0 1px rgba(30,27,25,.16)'),
    decl('boxShadow', 'inset 0 0 0 1px rgba(30,27,25,.12)'),
  ]
  const v = buildVocabulary(page, root, { color: 0, length: 0, duration: 0 })
  expect(Object.values(v.shadows)).toEqual([
    'inset 0 0 0 1px rgba(30,27,25,.16)',
    'inset 0 0 0 1px rgba(30,27,25,.12)',
  ])
  const name = nameIn(v)
  expect(name('boxShadow', 'inset 0 0 0 1px rgba(30,27,25,.12)')).toBe(
    'elevation=shadow-2',
  )
})

test('a clamp that scales with its box is never the fluid token that scales with the viewport, whatever its ends', () => {
  const box = decl('width', 'clamp(260px, 30%, 420px)')
  const uses = [decl('gap', 'clamp(260px, 30vw, 420px)'), box]
  for (const tolerance of [undefined, { color: 0, length: 0, duration: 0 }]) {
    const vocab = buildVocabulary(uses, new Map(), tolerance)
    expect(Object.values(vocab.fluid).sort()).toEqual([
      'clamp(260px, 30%, 420px)',
      'clamp(260px, 30vw, 420px)',
    ])
    const outcome = classify(box, vocab, new Map())
    expect(outcome.kind).toBe('token')
    expect(vocab.fluid[(outcome as { token: string }).token]).toBe(
      'clamp(260px, 30%, 420px)',
    )
  }
})

test('an exact import keeps two clamps apart when their preferred values differ', () => {
  const uses = [
    decl('gap', 'clamp(16px, 1rem + 2vw, 40px)'),
    decl('gap', 'clamp(16px, 0.5rem + 3vw, 40px)'),
  ]
  const exact = buildVocabulary(uses, new Map(), {
    color: 0,
    length: 0,
    duration: 0,
  })
  expect(Object.keys(exact.fluid)).toHaveLength(2)
})
