import { describe, expect, it } from 'vitest'

import { createWebRenderer } from '../server/index.ts'
import { defineSystem, defineToken } from '../system/definers.ts'
import type { Variants } from '../types/index.ts'
import { buildStyles } from './index.ts'

const ui = defineSystem({
  id: 'sub',
  tokens: {
    opacity: defineToken({
      values: [0, 0.5, 1],
      resolve: (opacity: number) => ({ opacity }),
    }),
    gap: defineToken({
      values: [0, 4, 8, 12],
      resolve: (gap: number) => ({ gap }),
    }),
    content: defineToken({
      values: ['""', '"+"'],
      resolve: (content: string) => ({ content }),
    }),
    position: defineToken({
      values: ['relative', 'absolute'],
      resolve: (position: string) => ({ position }),
    }),
  },
})

const card = ui
  .stylesheet({
    Root: { gap: 4, '::after': { content: '""' } },
    Label: { opacity: 1, ':hover': { opacity: 0.5 } },
  })
  .variants(
    ($: Variants<{ size: 'small' | 'large' }>) => ({
      [$.size('large')]: { Root: { gap: 12 } },
    }),
    { defaults: { size: 'small' } },
  )

describe('a subset build', () => {
  const full = buildStyles(ui)
  const subset = buildStyles(ui, { subset: { sheets: [card] } })

  it('writes only the token values and pseudo element fields its sheets use', () => {
    for (const unused of [
      // Root's part draws its '::after' in its own rule.
      '.sub--toned-after-content::after{',
      '.sub--gap_0{',
      '.sub--gap_8{',
      '.sub--opacity_0{',
      // Only compiled parts use these: each carries the declarations.
      '.sub--gap_4{',
      '.sub--gap_12{',
      '.sub--opacity_1{',
      // Label's hover writes it in its part's native rule: no element
      // renders the class.
      '.sub--opacity_0\\.5{',
      '.sub--position_relative{',
      '.sub--toned-after-opacity::after{',
      '.sub--toned-before-content::before{',
    ]) {
      expect(full.css).toContain(unused)
      expect(subset.css).not.toContain(unused)
    }
    expect(subset.manifest.subset).toEqual({
      atoms: [],
      carried: ['gap_12', 'gap_4', 'opacity_0.5', 'opacity_1'],
      pseudoElements: [],
      carriedPseudo: ['after:content'],
      // Label's hover is its part's native rule: nothing reads the toggle.
      states: [],
      carriedStates: ['hover'],
      alphas: [],
      media: [],
      // Root's '::after' field (once per size: each carries its own gap
      // atom) and Label's hover chain, written as classes
      // (build/parts.test.ts).
      parts: [
        expect.stringMatching(/^[0-9a-z]{14}$/),
        expect.stringMatching(/^[0-9a-z]{14}$/),
        expect.stringMatching(/^[0-9a-z]{14}$/),
      ],
      // Both of Root's parts draw the same '::after': one shared rule.
      shared: [[0], [], [0]],
    })
    expect(full.manifest.subset).toBeUndefined()
  })

  it('renders its sheets exactly as the full build does', () => {
    const renderer = (manifest: typeof full.manifest) =>
      createWebRenderer(ui, { manifest, tokens: {} })
    // Compiled part classes replace inline styles; build/parts.test.ts
    // checks they carry the same declarations.
    const atomsOnly = {
      ...subset.manifest,
      subset: {
        ...subset.manifest.subset!,
        atoms: [
          ...subset.manifest.subset!.atoms,
          ...subset.manifest.subset!.carried!,
        ],
        states: [
          ...subset.manifest.subset!.states,
          ...subset.manifest.subset!.carriedStates!,
        ],
        pseudoElements: [
          ...subset.manifest.subset!.pseudoElements,
          ...subset.manifest.subset!.carriedPseudo!,
        ],
        parts: [],
        carried: [],
        carriedStates: [],
        carriedPseudo: [],
      },
    }
    for (const variants of [{}, { size: 'large' as const }])
      expect(renderer(atomsOnly).resolve(card, { variants })).toEqual(
        renderer(full.manifest).resolve(card, { variants }),
      )
  })

  it('refuses a sheet that needs a value the subset left out', () => {
    const other = ui.stylesheet({ Root: { gap: 8 } })
    expect(() =>
      createWebRenderer(ui, { manifest: subset.manifest, tokens: {} }).resolve(
        other,
      ),
    ).toThrow(/gap_8.*left out.*buildStyles\(\{ subset \}\)/)
    const pseudo = ui.stylesheet({
      Root: { '::before': { content: '"+"' } },
    } as never)
    expect(() =>
      createWebRenderer(ui, { manifest: subset.manifest, tokens: {} }).resolve(
        pseudo,
      ),
    ).toThrow(/'::before' content.*left out/)
  })

  it('refuses an inline token object that needs a value the subset left out', () => {
    const renderer = createWebRenderer(ui, {
      manifest: subset.manifest,
      tokens: {},
    })
    // Label's hover is its part's native rule, so 0.5 has no rule alone.
    expect(() => renderer.t({ opacity: 0.5 } as never).className).toThrow(
      /opacity_0\.5.*left out/,
    )
    // Only compiled parts carry gap 4: the CSS has no rule for it alone.
    expect(() => renderer.t({ gap: 4 } as never).className).toThrow(
      /gap_4.*left out/,
    )
    // An inline object resolves when it is read.
    expect(() => renderer.t({ opacity: 0 } as never).className).toThrow(
      /opacity_0.*left out/,
    )
  })
})

describe('a subset build whose states only compiled parts read', () => {
  const hovering = defineSystem({
    id: 'tog',
    tokens: {
      opacity: defineToken({
        values: [0.5, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
    },
    conditions: { states: { open: '[data-open]', inside: '.menu' } },
  })
  const sheet = hovering.stylesheet({
    Root: { opacity: 1, ':hover': { opacity: 0.5 }, ':open': { opacity: 0.5 } },
    Item: { opacity: 1, ':inside': { opacity: 0.5 } },
  })
  const built = buildStyles(hovering, { subset: { sheets: [sheet] } })

  it('writes no toggle a native rule replaced: every styled element would match it', () => {
    expect(built.css).toContain(':where(:hover)')
    expect(built.css).toContain(':where([data-open])')
    for (const toggle of [
      '--tog-toned_hover',
      '--tog-toned_open',
      '._:hover',
      '._[data-open]',
    ])
      expect(built.css).not.toContain(toggle)
    expect(built.manifest.subset?.carriedStates).toEqual(['hover', 'open'])
  })

  it('keeps a toggle a part still reads in its chain', () => {
    // A descendant state has no native form: the part reads its toggle.
    expect(built.css).toContain('var(--tog-toned_inside')
    expect(built.css).toContain('@property --tog-toned_inside')
    expect(built.manifest.subset?.states).toEqual(['inside'])
  })

  it('renders the sheet, and refuses an inline object that needs a dropped toggle', () => {
    const renderer = createWebRenderer(hovering, {
      manifest: built.manifest,
      tokens: {},
    })
    expect(() => renderer.resolve(sheet)).not.toThrow()
    expect(
      () =>
        renderer.t({ opacity: 1, ':hover': { opacity: 0.5 } } as never)
          .className,
    ).toThrow(/hover.*left out/)
  })
})

describe('a subset build whose atoms only compiled parts carry', () => {
  const subset = buildStyles(ui, { subset: { sheets: [card] } })

  it('refuses a rendering it never compiled that needs one of them', () => {
    const uncompiled = {
      ...subset.manifest,
      subset: { ...subset.manifest.subset!, parts: [] },
    }
    const renderer = createWebRenderer(ui, { manifest: uncompiled, tokens: {} })
    expect(() => renderer.resolve(card)).toThrow(
      /sub--(gap_4|opacity_1).*only compiled parts carry/,
    )
  })
})

describe('a subset build with animations', async () => {
  const { defineAnimations } = await import('../system/index.ts')
  const motion = defineAnimations({
    rise: {
      keyframes: { from: { opacity: 0 }, to: { opacity: 1 } },
      duration: 100,
      reducedMotion: 'end',
    },
    sweep: {
      keyframes: { from: { opacity: 0 }, to: { opacity: 1 } },
      duration: 100,
      timeline: 'view()',
      reducedMotion: 'none',
    },
    spin: {
      keyframes: { '50%': { opacity: 0.5 }, to: { opacity: 1 } },
      duration: 100,
      reducedMotion: { at: '50%' },
    },
  })
  const moving = defineSystem({
    id: 'mov',
    tokens: { ...motion.tokens },
    conditions: { animations: motion.animations },
  })
  const sheet = moving.stylesheet({ Root: { animation: 'rise' } })
  const full = buildStyles(moving)
  const subset = buildStyles(moving, { subset: { sheets: [sheet] } })

  it('writes the keyframes and reduced-motion forms of only the animations its sheets play', () => {
    for (const name of ['rise', 'sweep', 'spin'])
      expect(full.css).toContain(`@keyframes mov-toned_${name}`)
    expect(subset.css).toContain('@keyframes mov-toned_rise')
    expect(subset.css).not.toContain('mov-toned_sweep')
    expect(subset.css).not.toContain('mov-toned_spin')
    expect(subset.css).not.toContain('@supports (animation-timeline')
  })

  it('keeps an animation a part plays under its own reduced-motion override', () => {
    const overridden = moving.stylesheet({
      Root: { animation: 'spin', reducedMotion: 'keep' },
    })
    const css = buildStyles(moving, { subset: { sheets: [overridden] } }).css
    expect(css).toContain('@keyframes mov-toned_spin')
    expect(css).not.toContain('mov-toned_rise')
  })

  it('keeps an animation only a compiled part plays, in a condition', () => {
    const hovered = moving.stylesheet({
      Root: { ':hover': { animation: 'rise' } },
    })
    const built = buildStyles(moving, { subset: { sheets: [hovered] } })
    expect(built.manifest.subset?.carried).toContain('animation_rise')
    expect(built.css).toContain('@keyframes mov-toned_rise')
  })

  it("keeps an animation only a pseudo element plays: the host's bridge names it", () => {
    const ringed = moving.stylesheet({
      Root: { '::after': { animation: 'spin' } },
    })
    const built = buildStyles(moving, { subset: { sheets: [ringed] } })
    const { css } = built
    // The renderer keeps what the build recorded: it renders the sheet.
    expect(() =>
      createWebRenderer(moving, { manifest: built.manifest }).resolve(ringed),
    ).not.toThrow()
    expect(css).toContain('mov-toned_spin')
    expect(css).toContain('@keyframes mov-toned_spin')
    expect(css).not.toContain('@keyframes mov-toned_rise')
  })

  it('keeps the keyframes of an animation it names, which plain CSS outside the sheets plays', () => {
    const built = buildStyles(moving, {
      subset: { sheets: [sheet], animations: ['spin'] },
    })
    // Its own keyframes, and its reduced-motion form with them.
    expect(built.css.match(/@keyframes mov-toned_spin \{/g)).toHaveLength(2)
    expect(built.manifest.subset?.animations).toEqual(['spin'])
    // Only the keyframes: no sheet plays it, so no class is written, and a
    // renderer still refuses a sheet that would.
    expect(built.css).not.toContain('.mov--animation_spin')
    expect(built.css).not.toContain('mov-toned_sweep')
    const spinning = moving.stylesheet({ Root: { animation: 'spin' } })
    expect(() =>
      createWebRenderer(moving, { manifest: built.manifest }).resolve(spinning),
    ).toThrow(/animation_spin/)
  })

  it('refuses to keep an animation the system does not declare', () => {
    expect(() =>
      buildStyles(moving, {
        // @ts-expect-error: not one of the system's animations
        subset: { sheets: [sheet], animations: ['twirl'] },
      }),
    ).toThrow(/twirl.*rise, sweep, spin/)
  })
})

describe('animations with the same keyframes', async () => {
  const { defineAnimations } = await import('../system/index.ts')
  const keyframes = { from: { opacity: 0 }, to: { opacity: 1 } }
  const motion = defineAnimations({
    on: { keyframes, duration: 100, reducedMotion: 'end' },
    'on-2': { keyframes, duration: 300, delay: 50, reducedMotion: 'end' },
    held: { keyframes, duration: 100, reducedMotion: 'none' },
  })
  const shared = defineSystem({
    id: 'same',
    tokens: { ...motion.tokens },
    conditions: { animations: motion.animations },
  })
  const late = shared.stylesheet({ Root: { animation: 'on-2' } })

  it('write those keyframes once, and each animation plays them with its own timing', () => {
    const { css } = buildStyles(shared)
    expect(css.match(/@keyframes same-toned_on \{from/g)).toHaveLength(1)
    expect(css).not.toContain('same-toned_on-2')
    expect(css).toContain(
      '.same--animation_on-2{animation-name:same-toned_on;animation-duration:300ms;animation-delay:50ms;',
    )
    // Another reduced-motion form is another animation.
    expect(css).toContain('@keyframes same-toned_held {from')
  })

  it('keep apart two that a phone plays differently', () => {
    const wipe = {
      keyframes: { from: { clipPath: 'inset(0 100% 0 0)' }, to: { clipPath: 'inset(0)' } },
      duration: 100,
      reducedMotion: 'none',
    } as const
    const apart = defineAnimations({
      wipe: { ...wipe, native: { keyframes: { from: { opacity: 0 }, to: { opacity: 1 } } } },
      unveil: { ...wipe, native: { keyframes: { from: { width: '0%' }, to: { width: '100%' } } } },
    })
    const system = defineSystem({
      id: 'apart',
      tokens: { ...apart.tokens },
      conditions: { animations: apart.animations },
    })
    system.stylesheet({ Root: { animation: 'unveil' } })
    const { css } = buildStyles(system)
    expect(css).toContain('animation-name:apart-toned_unveil;')
  })

  it('keep them in a subset that plays only the later name', () => {
    const { css } = buildStyles(shared, { subset: { sheets: [late] } })
    expect(css).toContain('@keyframes same-toned_on {from')
    expect(css).not.toContain('same-toned_held')
  })
})

describe('a subset build with states', () => {
  const stated = defineSystem({
    id: 'st',
    tokens: {
      opacity: defineToken({
        values: [0, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
    },
    conditions: {
      states: {
        open: '[data-open]',
        shut: '[data-shut]',
        lit: { selector: '[data-lit]', relations: ['ancestor'] },
      },
    },
  })
  const sheet = stated.stylesheet({
    Root: { opacity: 1, ':open': { opacity: 0 } },
    Label: { opacity: 1, ':focus-visible': { opacity: 0 } },
  } as never)
  const full = buildStyles(stated)
  const subset = buildStyles(stated, { subset: { sheets: [sheet] } })

  it('writes the toggles of only the states its sheets read', () => {
    // Both are compiled natively: the subset lists them, toggles carried.
    expect(subset.css).toContain(':where([data-open])')
    expect(subset.css).toContain(':where(:focus-visible)')
    for (const unused of [
      '--st-toned_open',
      '--st-toned_focus-visible',
      '--st-toned_shut',
      '--st-toned_lit',
      '--st-toned_src-lit',
      '--st-toned_hover',
      '--st-toned_active',
      '--st-toned_src-hover',
      '--st-toned_sib-hover',
    ]) {
      expect(full.css).toContain(unused)
      expect(subset.css).not.toContain(unused)
    }
    expect(subset.manifest.subset?.states).toEqual([])
    expect(subset.manifest.subset?.carriedStates).toEqual([
      'focus-visible',
      'open',
    ])
  })

  it('refuses a sheet that reads a state the subset left out', () => {
    const other = stated.stylesheet({
      Root: { opacity: 1, ':shut': { opacity: 0 } },
    } as never)
    expect(() =>
      createWebRenderer(stated, {
        manifest: subset.manifest,
        tokens: {},
      }).resolve(other),
    ).toThrow(/state 'shut'.*left out/)
  })
})

describe('a subset build with alpha colours', () => {
  const painted = defineSystem({
    id: 'al',
    tokens: {
      bgColor: defineToken({
        values: ['red', 'blue'],
        alphaChannel: ['backgroundColor'],
        resolve: (c: string) => ({ backgroundColor: c }),
      }),
      textColor: defineToken({
        values: ['red', 'blue'],
        alphaChannel: ['color'],
        resolve: (c: string) => ({ color: c }),
      }),
    },
  })
  const sheet = painted.stylesheet({
    Root: { bgColor: 'red/50', textColor: 'blue' },
    Plain: { bgColor: 'blue' },
  } as never)
  const full = buildStyles(painted)
  const subset = buildStyles(painted, { subset: { sheets: [sheet] } })

  it('writes the alpha machinery only for the colour values its sheets wash', () => {
    for (const used of [
      'color-mix(in oklab, red calc(var(--al-toned-alpha-background-color',
      '@property --al-toned-alpha-background-color',
      '.al--bgColor\\$50{',
      '.al--textColor_blue{color:blue;}',
      '.al--bgColor_blue{background-color:blue;}',
    ])
      expect(subset.css).toContain(used)
    for (const unused of [
      '.al--bgColor\\$10{',
      '.al--textColor\\$50{',
      '--al-toned-alpha-color',
    ]) {
      expect(full.css).toContain(unused)
      expect(subset.css).not.toContain(unused)
    }
    expect(subset.manifest.subset?.alphas).toEqual(['bgColor_red'])
  })

  it('refuses a sheet that washes a colour the subset left plain', () => {
    const other = painted.stylesheet({
      Root: { textColor: 'blue/50' },
    } as never)
    expect(() =>
      createWebRenderer(painted, {
        manifest: subset.manifest,
        tokens: {},
      }).resolve(other),
    ).toThrow(/alpha.*textColor.*left out/)
  })

  it('refuses a sheet that washes a value the subset left plain, though it washes another', () => {
    const other = painted.stylesheet({
      Root: { bgColor: 'blue/50' },
    } as never)
    expect(() =>
      createWebRenderer(painted, {
        manifest: subset.manifest,
        tokens: {},
      }).resolve(other),
    ).toThrow(/alpha on bgColor 'blue'.*left out/)
  })
})

describe('a subset build with media conditions', () => {
  const sized = defineSystem({
    id: 'md',
    tokens: {
      opacity: defineToken({
        values: [0, 1],
        resolve: (opacity: number) => ({ opacity }),
      }),
    },
    conditions: {
      media: {
        wide: 600,
        huge: 1200,
        motion: '(prefers-reduced-motion: no-preference)',
      },
    },
  })
  const sheet = sized.stylesheet({
    Root: { opacity: 0, '@wide': { opacity: 1 } },
  } as never)
  const full = buildStyles(sized)
  const subset = buildStyles(sized, { subset: { sheets: [sheet] } })

  it('writes the toggles of only the media conditions its sheets read', () => {
    expect(subset.css).toContain('--md-media-wide:')
    for (const unused of ['--md-media-huge', '--md-media-motion']) {
      expect(full.css).toContain(unused)
      expect(subset.css).not.toContain(unused)
    }
    expect(subset.manifest.subset?.media).toEqual(['wide'])
  })

  it('refuses a sheet that reads a media condition the subset left out', () => {
    const other = sized.stylesheet({
      Root: { opacity: 0, '@huge': { opacity: 1 } },
    } as never)
    expect(() =>
      createWebRenderer(sized, {
        manifest: subset.manifest,
        tokens: {},
      }).resolve(other),
    ).toThrow(/media 'huge'.*left out/)
  })
})
