import { defineAnimations } from '@toned/core'
import { buildStyles } from '@toned/core/build'
import { createTokenStyles, createWebRenderer, cssVariableTokens } from '@toned/core/server'
import { describe, expect, test } from 'vitest'

import { defineSiteSystem, fluid, glass } from './index.ts'

const brand = defineSiteSystem({
  id: 'test-site',
  colors: ['paper', 'ink', 'signal'],
  fonts: ['sans', 'display'],
  type: {
    hero: { fontFamily: 'var(--font-display)', fontSize: fluid(2.75, 6.5) },
    body: { fontFamily: 'var(--font-sans)', fontSize: '1.0625rem' },
  },
  radii: { sm: '0.5rem', lg: '1.25rem' },
  shadows: { card: '0 8px 24px -12px rgb(0 0 0 / 0.14)' },
  materials: { glass: glass({ fill: 'paper', alpha: 72, blur: 18 }) },
  widths: { text: '40rem', content: '76rem' },
  fluid: { section: fluid(5.5, 9.5), gutter: fluid(1.25, 2.5) },
  grids: { split: '1fr 1fr', lead: 'minmax(0, 5fr) minmax(0, 7fr)' },
  ease: 'cubic-bezier(0.2, 0.7, 0.1, 1)',
  durations: { fast: 160, base: 320, slow: 640 },
  properties: { translate: ['0 -4px', '-50% 0'], visibility: ['hidden'] },
  parameters: { '--i': 'number', '--c': ['#46677A', '#8FAABA'] },
  steps: [0.25, 3.5],
  transitions: {
    reveal: [
      { property: 'opacity', duration: 600 },
      { property: 'translate', duration: 800, easing: 'ease', delay: 100 },
    ],
  },
  rules: {
    px2: '2px solid',
    'dashed-px1.5': '1.5px dashed',
    'width-px3': '3px',
  },
  sizes: ['100svh', '72%', 'calc(100% - 34px)'],
  variables: ['--p', '--deep'],
  values: {
    opacity: ['calc(1 - var(--p) * 1.6)'],
    textColor: ['var(--deep, var(--color-ink))'],
    paddingX: ['max(24px, 50vw - 640px)'],
  },
  backgrounds: {
    glow: 'radial-gradient(closest-side, #fff, transparent)',
  },
  animations: defineAnimations({
    fade: {
      keyframes: { from: { opacity: '0' }, to: { opacity: '1' } },
      duration: 700,
      easing: 'ease-out',
      iterations: 1,
      reducedMotion: 'none',
    },
  }),
})

/** The least a brand declares, for tests that add one field to it. */
const bare = {
  colors: [],
  fonts: [],
  type: {},
  radii: {},
  shadows: {},
  materials: {},
  widths: {},
  fluid: {},
  grids: {},
  ease: 'ease',
  durations: { base: 320 },
  animations: defineAnimations({}),
} as const

const run = (input: Record<string, unknown>) =>
  brand.exec({ tokens: {}, useClassName: false, platform: 'web' }, input)
    .style as Record<string, unknown>

describe('fluid', () => {
  test('interpolates linearly between 360px and 1440px viewports', () => {
    expect(fluid(5.5, 9.5)).toBe(
      'clamp(5.5rem, calc(4.1667rem + 5.9259vw), 9.5rem)',
    )
  })

  test('refuses a minimum above the maximum', () => {
    expect(() => fluid(4, 2)).toThrow(/min/)
  })
})

describe('defineSiteSystem', () => {
  test('colours resolve to the brand custom properties', () => {
    expect(
      run({ bgColor: 'paper', textColor: 'ink', borderColor: 'signal' }),
    ).toEqual({
      backgroundColor: 'var(--color-paper)',
      color: 'var(--color-ink)',
      borderTopColor: 'var(--color-signal)',
      borderRightColor: 'var(--color-signal)',
      borderBottomColor: 'var(--color-signal)',
      borderLeftColor: 'var(--color-signal)',
    })
  })

  test('any colour takes an alpha without enumerating it', () => {
    const style = run({ bgColor: 'ink/12' })
    expect(JSON.stringify(style)).toContain('--color-ink')
    expect(JSON.stringify(style)).toContain('0.12')
  })

  test('spacing is quarter-rem steps plus the brand fluid steps', () => {
    expect(run({ padding: 6, paddingY: 'section', gap: 'gutter' })).toEqual({
      paddingLeft: '1.5rem',
      paddingRight: '1.5rem',
      paddingTop: fluid(5.5, 9.5),
      paddingBottom: fluid(5.5, 9.5),
      gap: fluid(1.25, 2.5),
    })
  })

  test('type roles, radii, shadows and widths come from the brand', () => {
    expect(
      run({
        typeRole: 'body',
        radius: 'lg',
        elevation: 'card',
        contentWidth: 'text',
      }),
    ).toEqual({
      fontFamily: 'var(--font-sans)',
      fontSize: '1.0625rem',
      borderRadius: '1.25rem',
      boxShadow: '0 8px 24px -12px rgb(0 0 0 / 0.14)',
      width: '100%',
      maxWidth: '40rem',
    })
  })

  test('a material is one token for the whole surface', () => {
    const style = run({ material: 'glass' })
    expect(style['backdropFilter']).toBe('blur(18px) saturate(1.4)')
    expect(String(style['backgroundColor'])).toContain('--color-paper')
  })

  test('grid columns take a count or a named template', () => {
    expect(run({ gridCols: 3 })).toEqual({
      display: 'grid',
      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    })
    expect(run({ gridCols: 'lead' })).toEqual({
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 7fr)',
    })
  })

  test('a transition names its properties and optionally a duration', () => {
    expect(run({ transition: 'colors' })).toEqual({
      transitionProperty: 'color, background-color, border-color',
      transitionDuration: '320ms',
      transitionTimingFunction: 'cubic-bezier(0.2, 0.7, 0.1, 1)',
      transitionDelay: '0ms',
    })
    expect(run({ transition: 'transform/slow' })['transitionDuration']).toBe(
      '640ms',
    )
  })

  test('the base layout vocabulary is there without re-declaring it', () => {
    expect(
      run({
        position: 'absolute',
        inset: 0,
        zIndex: '10',
        opacity: 0.5,
        cursor: 'pointer',
        pointerEvents: 'none',
        objectFit: 'cover',
        aspectRatio: '4/5',
      }),
    ).toEqual({
      position: 'absolute',
      top: '0',
      right: '0',
      bottom: '0',
      left: '0',
      zIndex: '10',
      opacity: 0.5,
      cursor: 'pointer',
      pointerEvents: 'none',
      objectFit: 'cover',
      aspectRatio: '4/5',
    })
  })

  test('hairlines, weight and italic come with it', () => {
    expect(
      run({ borderTopWidth: 'thin', weight: 'semibold', italic: true }),
    ).toEqual({
      borderTopWidth: '1px',
      borderTopStyle: 'solid',
      fontWeight: '600',
      fontStyle: 'italic',
    })
  })

  test('an overlay can ask for its own compositor layer', () => {
    expect(run({ layer: 'own' })).toEqual({ willChange: 'transform' })
  })

  test('declares the brand colours, fonts, variables and parameters as external variables', () => {
    const vars =
      (brand.config as { externalCssVariables?: readonly string[] } | undefined)
        ?.externalCssVariables ?? []
    expect([...vars].sort()).toEqual(
      [
        '--c',
        '--i',
        '--p',
        '--deep',
        '--color-ink',
        '--color-paper',
        '--color-signal',
        '--font-display',
        '--font-sans',
      ].sort(),
    )
  })
})

describe('page behaviour', () => {
  const page = defineSiteSystem({
    id: 'page-site',
    colors: ['paper'],
    fonts: ['sans'],
    type: {},
    radii: {},
    shadows: {},
    materials: {},
    widths: {},
    fluid: {},
    grids: {},
    ease: 'ease',
    durations: { base: 320 },
    animations: defineAnimations({}),
    contexts: { js: { root: '[data-js]' }, hero: { states: ['in'] } },
    states: { in: '[data-in]' },
    variables: ['--p', '--i'],
  })

  test('contexts pass through: a no-JS gate and a section state', () => {
    const sheet = page.stylesheet({
      Root: {
        opacity: 1,
        '@within js': { opacity: 0 },
        '@within hero:in': { opacity: 1 },
      },
    })
    expect(sheet).toBeDefined()
    expect(() =>
      // @ts-expect-error -- not a declared context
      page.stylesheet({ Root: { '@within menu': { opacity: 0 } } }),
    ).toThrow(/unknown context 'menu'/)
  })

  test('runtime variables a script writes are declared, not renamed', () => {
    const vars =
      (page.config as { externalCssVariables?: readonly string[] } | undefined)
        ?.externalCssVariables ?? []
    expect(vars).toEqual(expect.arrayContaining(['--p', '--i']))
    page.stylesheet({
      Root: { $style: { opacity: 'calc(1 - var(--p) * 1.6)' } },
    })
  })

  test('scrollbars and the details marker are bridges', () => {
    page.stylesheet({
      Root: {
        $bridge: {
          scrollbar: { display: 'none' },
          'details-marker': { display: 'none' },
        },
      },
    })
    expect(() =>
      page.stylesheet({
        Root: { $bridge: { marker: { display: 'none' } } as never },
      }),
    ).toThrow(/marker/)
  })
})

describe('animation timing', () => {
  test('a part can time its animation: duration, delay and easing beside it', () => {
    expect(
      run({ animation: 'fade', duration: 300, delay: 120, easing: 'ease-in' }),
    ).toMatchObject({
      animationDuration: '300ms',
      animationDelay: '120ms',
      animationTimingFunction: 'ease-in',
    })
  })
})

describe('declared properties', () => {
  test('a property the brand declares takes exactly the values it lists', () => {
    expect(run({ translate: '-50% 0', visibility: 'hidden' })).toMatchObject({
      translate: '-50% 0',
      visibility: 'hidden',
    })
  })

  test('a declared property may not shadow a site token', () => {
    expect(() =>
      defineSiteSystem({
        id: 'shadow',
        colors: [],
        fonts: [],
        type: {},
        radii: {},
        shadows: {},
        materials: {},
        widths: {},
        fluid: {},
        grids: {},
        ease: 'ease',
        durations: { base: 320 },
        animations: defineAnimations({}),
        properties: { display: ['contents'] },
      }),
    ).toThrow(/display is a site token/)
  })
})

describe('paint keywords and backgrounds', () => {
  test('colours take transparent and currentColor; SVG paints also take none', () => {
    expect(brand.tokens.svgFill.values).toEqual(
      expect.arrayContaining(['paper', 'none', 'transparent', 'currentColor']),
    )
    expect(run({ svgFill: 'none', svgStroke: 'currentColor' })).toEqual({
      fill: 'none',
      stroke: 'currentColor',
    })
    expect(brand.tokens.bgColor.values).not.toContain('none')
    expect(run({ bgColor: 'transparent' })).toEqual({
      backgroundColor: 'transparent',
    })
  })

  test('a brand names its gradients and images; bg sets the shorthand, bgImage the image', () => {
    expect(brand.tokens.bg.values).toEqual(['none', 'glow'])
    expect(run({ bg: 'glow' })).toEqual({
      background: 'radial-gradient(closest-side, #fff, transparent)',
    })
    expect(run({ bg: 'none' })).toEqual({ background: 'none' })
    expect(run({ material: 'none' })).toEqual({
      backdropFilter: 'none',
      WebkitBackdropFilter: 'none',
    })
    expect(run({ bgImage: 'glow' })).toEqual({
      backgroundImage: 'radial-gradient(closest-side, #fff, transparent)',
    })
  })
})

describe('brand transitions', () => {
  test('a named transition sets every layer exactly, the brand ease by default', () => {
    expect(run({ transition: 'reveal' })).toEqual({
      transitionProperty: 'opacity, translate',
      transitionDuration: '600ms, 800ms',
      transitionTimingFunction: 'cubic-bezier(0.2, 0.7, 0.1, 1), ease',
      transitionDelay: '0ms, 100ms',
    })
  })

  test('none turns transitions off', () => {
    expect(run({ transition: 'none' })).toEqual({
      transitionProperty: 'none',
      transitionDuration: '0s',
      transitionTimingFunction: 'ease',
      transitionDelay: '0s',
    })
  })
})

describe('the CSS vocabulary a page reaches for', () => {
  test('a brand extends any site token with literal values a script drives', () => {
    const values = brand.tokens as unknown as Record<
      string,
      { values: readonly unknown[] }
    >
    expect(values['opacity']!.values).toContain('calc(1 - var(--p) * 1.6)')
    expect(values['textColor']!.values).toEqual(
      expect.arrayContaining(['ink', 'var(--deep, var(--color-ink))']),
    )
    expect(
      run({
        opacity: 'calc(1 - var(--p) * 1.6)',
        textColor: 'var(--deep, var(--color-ink))',
        paddingX: 'max(24px, 50vw - 640px)',
      }),
    ).toEqual({
      opacity: 'calc(1 - var(--p) * 1.6)',
      color: 'var(--deep, var(--color-ink))',
      paddingLeft: 'max(24px, 50vw - 640px)',
      paddingRight: 'max(24px, 50vw - 640px)',
    })
    expect(run({ textColor: 'ink' })).toEqual({ color: 'var(--color-ink)' })
    expect(() =>
      defineSiteSystem({ ...bare, id: 'nope', values: { nope: ['1'] } }),
    ).toThrow(/nope is not a site token/)
  })

  test('a transition layer may delay by an expression a script drives', () => {
    const staggered = defineSiteSystem({
      ...bare,
      id: 'stagger',
      variables: ['--i'],
      transitions: {
        stagger: [
          {
            property: 'opacity',
            duration: 600,
            delay: 'calc(.3s + var(--i) * .055s)',
          },
        ],
      },
    })
    expect(
      staggered.exec(
        { tokens: {}, useClassName: false, platform: 'web' },
        { transition: 'stagger' },
      ).style,
    ).toMatchObject({ transitionDelay: 'calc(.3s + var(--i) * .055s)' })
  })

  test('a brand names its exact sizes; they join every space token as static values', () => {
    const values = brand.tokens as unknown as Record<
      string,
      { values: readonly unknown[] }
    >
    for (const name of ['height', 'width', 'paddingTop', 'gap', 'marginTop'])
      expect(values[name]!.values).toEqual(
        expect.arrayContaining(['100svh', '72%', 'calc(100% - 34px)']),
      )
    expect(
      run({ height: '100svh', width: '72%', paddingTop: 'calc(100% - 34px)' }),
    ).toEqual({
      height: '100svh',
      width: '72%',
      paddingTop: 'calc(100% - 34px)',
    })
  })

  test('size props take the intrinsic keywords; max sizes take none', () => {
    const values = brand.tokens as unknown as Record<
      string,
      { values: readonly unknown[] }
    >
    for (const name of ['width', 'height', 'minWidth', 'maxWidth'])
      expect(values[name]!.values).toEqual(
        expect.arrayContaining(['max-content', 'min-content', 'fit-content']),
      )
    expect(values['maxWidth']!.values).toContain('none')
    expect(values['maxHeight']!.values).toContain('none')
    expect(values['width']!.values).not.toContain('none')
    expect(values['paddingTop']!.values).not.toContain('max-content')
    expect(run({ width: 'max-content', maxWidth: 'none' })).toEqual({
      width: 'max-content',
      maxWidth: 'none',
    })
  })

  test('grid alignment takes start and end; display takes contents', () => {
    const values = brand.tokens as unknown as Record<
      string,
      { values: readonly unknown[] }
    >
    for (const name of [
      'alignItems',
      'alignSelf',
      'justifySelf',
      'justifyItems',
      'alignContent',
    ])
      expect(values[name]!.values).toEqual(
        expect.arrayContaining(['start', 'end']),
      )
    expect(values['display']!.values).toContain('contents')
    expect(
      run({
        alignItems: 'end',
        alignSelf: 'start',
        justifySelf: 'end',
        justifyItems: 'start',
        alignContent: 'start',
        display: 'contents',
      }),
    ).toEqual({
      alignItems: 'end',
      alignSelf: 'start',
      justifySelf: 'end',
      justifyItems: 'start',
      alignContent: 'start',
      display: 'contents',
    })
  })

  test('an offset takes the site steps, below zero too, and the brand sizes', () => {
    const values = brand.tokens as unknown as Record<
      string,
      { values: readonly unknown[] }
    >
    for (const name of ['top', 'left', 'right', 'bottom'])
      expect(values[name]!.values).toEqual(
        expect.arrayContaining([-10, 14, 3.5, '72%', 'auto']),
      )
    expect(run({ top: -10, left: 14, right: '72%', bottom: 'auto' })).toEqual({
      top: '-2.5rem',
      left: '3.5rem',
      right: '72%',
      bottom: 'auto',
    })
  })

  test('alignment takes the first and last baselines; font style takes normal', () => {
    for (const name of ['alignItems', 'alignSelf'] as const)
      expect(brand.tokens[name].values).toEqual(
        expect.arrayContaining(['first baseline', 'last baseline']),
      )
    expect(run({ alignItems: 'first baseline', fontStyle: 'normal' })).toEqual({
      alignItems: 'first baseline',
      fontStyle: 'normal',
    })
    expect(run({ fontStyle: 'italic' })).toEqual({ fontStyle: 'italic' })
  })

  test('a layer may sit behind its parent', () => {
    expect(brand.tokens.zIndex.values).toEqual(expect.arrayContaining([-1, -2]))
  })

  test('colour, radius and type role may inherit', () => {
    expect(
      run({ textColor: 'inherit', radius: 'inherit', typeRole: 'inherit' }),
    ).toEqual({ color: 'inherit', borderRadius: 'inherit', font: 'inherit' })
  })

  test('each corner takes its own radius', () => {
    expect(
      run({
        radiusTopLeft: 'none',
        radiusTopRight: 'sm',
        radiusBottomRight: 'sm',
        radiusBottomLeft: 'none',
      }),
    ).toEqual({
      borderTopLeftRadius: '0',
      borderTopRightRadius: '0.5rem',
      borderBottomRightRadius: '0.5rem',
      borderBottomLeftRadius: '0',
    })
  })

  test('a brand names its border rules beyond the hairline', () => {
    expect(brand.tokens.borderWidth.values).toEqual([
      'thin',
      'none',
      'px2',
      'dashed-px1.5',
      'width-px3',
    ])
    expect(run({ borderWidth: 'width-px3' })).toEqual({
      borderTopWidth: '3px',
      borderRightWidth: '3px',
      borderBottomWidth: '3px',
      borderLeftWidth: '3px',
    })
    expect(run({ borderWidth: 'dashed-px1.5' })).toMatchObject({
      borderTopWidth: '1.5px',
      borderStyle: 'dashed',
    })
    expect(
      run({ borderTopColor: 'ink', borderBottomColor: 'currentColor' }),
    ).toEqual({
      borderTopColor: 'var(--color-ink)',
      borderBottomColor: 'currentColor',
    })
    expect(run({ borderTopWidth: 'px2' })).toEqual({
      borderTopWidth: '2px',
      borderTopStyle: 'solid',
    })
  })
})

describe('steps', () => {
  test('a brand adds the lengths the shared scale lacks', () => {
    const tokens = brand.tokens as unknown as Record<
      string,
      { values: readonly unknown[] }
    >
    for (const name of ['width', 'gap', 'marginTop'])
      expect(tokens[name]!.values).toEqual(
        expect.arrayContaining([0.25, 3.5, 4]),
      )
    expect(run({ width: 0.25, gap: 3.5, marginTop: 3.5 })).toMatchObject({
      width: '0.0625rem',
      gap: '0.875rem',
      marginTop: '0.875rem',
    })
  })
})

describe('alphas', () => {
  test('a brand adds the wash steps the shared alpha scale lacks, so they compile to classes', () => {
    const site = defineSiteSystem({
      ...bare,
      id: 'washes',
      colors: ['ink'],
      alphas: [12, 84],
    })
    const sheet = site.stylesheet({ Veil: { bgColor: 'ink/12' } })
    const { css, manifest } = buildStyles(site, { sheets: [sheet] })
    const veil = createWebRenderer(site, { manifest }).resolve(sheet).Veil
    expect(JSON.stringify(veil.style ?? {})).not.toContain('toned-alpha')
    expect(css).toContain('0.12')
  })
})

describe('type roles', () => {
  test('a role under font: inherit inherits every longhand but its own', () => {
    const site = defineSiteSystem({
      ...bare,
      id: 'inherits',
      type: { control: { font: 'inherit', fontSize: '14px' } },
    })
    const sheet = site.stylesheet({ Button: { typeRole: 'control' } })
    const { css, manifest } = buildStyles(site, { sheets: [sheet] })
    const button = createWebRenderer(site, { manifest }).resolve(sheet).Button
    expect(css).toContain(
      '.inherits--typeRole_control{font:inherit;font-size:14px;}',
    )
    expect(button.className).toContain('inherits--typeRole_control')
  })
})

describe('margin', () => {
  test('a document offsets one element from its flow on the space scale', () => {
    expect(run({ marginTop: 7, marginBottom: 0 })).toMatchObject({
      marginTop: '1.75rem',
      marginBottom: '0rem',
    })
    expect(run({ marginLeft: -2 })).toMatchObject({ marginLeft: '-0.5rem' })
    expect(run({ marginY: 4 })).toMatchObject({
      marginTop: '1rem',
      marginBottom: '1rem',
    })
    expect(run({ margin: 0 })).toMatchObject({ marginTop: '0rem' })
  })

  test('marginX still centres', () => {
    expect(run({ marginX: 'auto' })).toMatchObject({
      marginLeft: 'auto',
      marginRight: 'auto',
    })
  })
})

describe('parameters', () => {
  test('a part sets a custom property the brand declares, typed: any number, or one of the listed values', () => {
    expect(run({ '--i': 3, '--c': '#8FAABA' })).toMatchObject({
      '--i': '3',
      '--c': '#8FAABA',
    })
  })

  test('a parameter is a custom property', () => {
    expect(() =>
      defineSiteSystem({
        id: 'param',
        colors: [],
        fonts: [],
        type: {},
        radii: {},
        shadows: {},
        materials: {},
        widths: {},
        fluid: {},
        grids: {},
        ease: 'ease',
        durations: { base: 320 },
        animations: defineAnimations({}),
        // The type takes any key here; the runtime refuses one without --.
        parameters: { i: 'number' },
      }),
    ).toThrow(/parameter i is not a custom property/)
  })
})

describe('registered parameters', () => {
  const tinted = defineSiteSystem({
    ...bare,
    id: 'tint',
    parameters: {
      '--paper': {
        syntax: '<color>',
        initial: '#F7F4EF',
        values: ['#F3F3F1', '#F9F4EA'],
      },
      '--lift': { syntax: '<number>', initial: '0', inherits: false },
    },
  })

  test('a registered parameter is a typed custom property the document layer registers', () => {
    expect(tinted.documentCss).toContain(
      "@property --paper{syntax:'<color>';inherits:true;initial-value:#F7F4EF}",
    )
    expect(tinted.documentCss).toContain(
      "@property --lift{syntax:'<number>';inherits:false;initial-value:0}",
    )
    const style = tinted.exec(
      { tokens: {}, useClassName: false, platform: 'web' },
      { '--paper': '#F9F4EA', '--lift': 2 },
    ).style as Record<string, unknown>
    expect(style).toMatchObject({ '--paper': '#F9F4EA', '--lift': '2' })
  })

  test('a registered parameter other than a number lists its values', () => {
    expect(() =>
      defineSiteSystem({
        ...bare,
        id: 'bad',
        parameters: { '--paper': { syntax: '<color>', initial: '#fff' } },
      }),
    ).toThrow(/--paper is a <color>; list the values a part may set/)
  })
})

describe('typing', () => {
  test('brand names type-check and unknown names do not', () => {
    brand.stylesheet({
      Root: {
        bgColor: 'ink/12',
        paddingY: 'section',
        transition: 'colors/slow',
        gridCols: 'lead',
        material: 'glass',
        typeRole: 'hero',
        radius: 'full',
        elevation: 'card',
        animation: 'fade',
        translate: '0 -4px',
      },
    })
    brand.stylesheet({
      // @ts-expect-error -- not a declared translate
      Root: { translate: '0 -5px' },
    })
    brand.stylesheet({
      // @ts-expect-error -- not a brand colour
      Root: { bgColor: 'teal' },
    })
    brand.stylesheet({
      // @ts-expect-error -- not a brand duration
      Root: { transition: 'colors/glacial' },
    })
    brand.stylesheet({
      // @ts-expect-error -- not a fluid step
      Root: { paddingY: 'enormous' },
    })
    expect(true).toBe(true)
  })
})

describe('scroll-driven motion', () => {
  test('a brand names a feature query and plays an animation on the scroll timeline', () => {
    const scrolled = defineSiteSystem({
      ...bare,
      id: 'scroll-site',
      media: {
        scrolled: 'supports (animation-timeline: scroll())',
        motion: '(prefers-reduced-motion: no-preference)',
      },
      animations: defineAnimations({
        shrink: {
          keyframes: { to: { transform: 'scale(.93)' } },
          easing: 'linear',
          fillMode: 'both',
          timeline: 'scroll(root)',
          reducedMotion: 'none',
        },
      }),
    })
    const sheet = scrolled.stylesheet({
      Root: {
        '@scrolled': { '@motion': { animation: 'shrink', range: '0 70svh' } },
        '@!scrolled': { opacity: 1 },
      },
    })
    expect(sheet).toBeDefined()
    const { css } = buildStyles(scrolled)
    expect(css).toContain('@supports (animation-timeline: scroll()) {')
    expect(css).toContain('animation-timeline:scroll(root);')
  })
})

describe('motion literals', () => {
  test('a delay the page writes as CSS is a static value of the delay token', () => {
    const timed = defineSiteSystem({
      ...bare,
      id: 'delay-site',
      parameters: { '--d': ['.55s', '.7s'] },
      values: { delay: ['.12s', 'var(--d)'] },
      animations: defineAnimations({
        pop: {
          keyframes: { from: { opacity: 0 } },
          duration: 400,
          reducedMotion: 'none',
        },
      }),
    })
    timed.stylesheet({ Root: { animation: 'pop', delay: 'var(--d)' } })
    timed.stylesheet({ Root: { animation: 'pop', delay: '.12s' } })
    const { css } = buildStyles(timed)
    // A parameter is the page's own variable: toned does not namespace it.
    expect(css).toContain('animation-delay:var(--d)')
    expect(css).toContain('animation-delay:.12s')
  })
})

describe('pseudo elements', () => {
  test('a site draws scroll buttons, scroll markers and the marker group, with their own states', () => {
    const site = defineSiteSystem({ ...bare, id: 'scroll', colors: ['ink'] })
    const sheet = site.stylesheet({
      Track: {
        '::scroll-button(*)': { opacity: 0, ':disabled': { opacity: 0.35 } },
        '::scroll-marker-group': { display: 'flex' },
      },
    })
    const { css, manifest } = buildStyles(site, { sheets: [sheet] })
    const track = createWebRenderer(site, { manifest }).resolve(sheet).Track
    expect(track.className).toContain('scroll--toned-scroll-button-opacity')
    expect(css).toContain('::scroll-button(*):disabled{opacity:')
    expect(css).toContain('::scroll-marker-group{display:')
  })

  test("a part's ::before block draws through the host, and the build emits its rules", () => {
    const site = defineSiteSystem({
      ...bare,
      id: 'pseudo',
      colors: ['ink'],
      properties: { content: ['""'] },
    })
    const sheet = site.stylesheet({
      Card: {
        position: 'relative',
        '::before': {
          content: '""',
          position: 'absolute',
          inset: 0,
          bgColor: 'ink',
          opacity: 0,
        },
        ':hover': { '::before': { opacity: 1 } },
      },
    })
    const { css, manifest } = buildStyles(site, { sheets: [sheet] })
    const card = createWebRenderer(site, { manifest }).resolve(sheet).Card
    const markers = card.className!.split(' ')
    // inset writes its four sides.
    for (const field of [
      'content',
      'position',
      'top',
      'left',
      'background-color',
      'opacity',
    ]) {
      expect(markers).toContain(`pseudo--toned-before-${field}`)
      expect(css).toContain(
        `.pseudo--toned-before-${field}::before{${field}:var(--pseudo-toned-before-${field})}`,
      )
    }
    expect(card.style['--pseudo-toned-before-content']).toBe('""')
    expect(card.style['--pseudo-toned-before-background-color']).toContain(
      'var(--color-ink)',
    )
    expect(card.style['opacity']).toBeUndefined()
  })
})

describe('declared types', () => {
  test('a state names the parts it relates to, beside a plain selector', () => {
    const site = defineSiteSystem({
      ...bare,
      id: 'declared-states',
      states: {
        checked: { selector: '[aria-checked="true"]', relations: ['ancestor'] },
        held: '[data-held]',
      },
    })
    expect(site.stylesheet({ Root: { opacity: 1, ':checked': { opacity: 0.5 } } })).toBeDefined()
  })

  test('a brand with a number parameter makes token styles', () => {
    const t = createTokenStyles(brand, {
      tokens: cssVariableTokens(),
      platform: 'web',
      useClassName: true,
    })
    expect(t).toBeDefined()
  })
})
