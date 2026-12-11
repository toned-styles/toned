import { describe, expect, test, vi } from 'vitest'

import { cssTestValue } from '../backends/css/test-values.test.helpers.ts'
import { resetWarnings } from '../utils/warn.ts'
import { getConfig, setConfig } from './config.ts'
import { defineSystem, defineToken, defineUnit } from './definers.ts'

function expectConditions(
  style: object,
  field: string,
  guards: readonly string[],
  values: readonly (string | number | undefined)[],
) {
  expect(values).toHaveLength(2 ** guards.length)
  for (let mask = 0; mask < values.length; mask++) {
    const toggles = Object.fromEntries(
      guards.map((guard, bit) => [guard, !!(mask & (1 << bit))]),
    )
    expect(
      String(cssTestValue(style, field, toggles)),
      JSON.stringify(toggles),
    ).toBe(String(values[mask]))
  }
}

type AnyStyle = Record<string, any>

describe('defineToken', () => {
  test('returns config unchanged (passthrough)', () => {
    const config = {
      values: ['primary', 'secondary'] as const,
      resolve: (v: 'primary' | 'secondary') => ({
        backgroundColor: v === 'primary' ? '#007bff' : '#6c757d',
      }),
    }

    const result = defineToken(config)
    expect(result).toBe(config)
  })
})

describe('defineUnit', () => {
  test('returns resolver unchanged (passthrough)', () => {
    const resolver = (value: number) => value * 4

    const result = defineUnit(resolver)
    expect(result).toBe(resolver)
  })
})

describe('defineSystem', () => {
  const bgColor = defineToken({
    values: ['primary', 'secondary'] as const,
    resolve: (v) => ({
      backgroundColor: v === 'primary' ? '#007bff' : '#6c757d',
    }),
  })

  const textColor = defineToken({
    values: ['white', 'black'] as const,
    resolve: (v) => ({
      color: v === 'white' ? '#fff' : '#000',
    }),
  })

  test('returns object with system, t, stylesheet, exec, and config properties', () => {
    const result = defineSystem({ bgColor, textColor })

    expect(result).toHaveProperty('system')
    expect(result).toHaveProperty('t')
    expect(result).toHaveProperty('stylesheet')
    expect(result).toHaveProperty('exec')
    expect(result).toHaveProperty('config')

    expect(typeof result.t).toBe('function')
    expect(typeof result.stylesheet).toBe('function')
    expect(typeof result.exec).toBe('function')
  })

  test('system contains the token definitions', () => {
    const result = defineSystem({ bgColor, textColor })

    expect(result.system.bgColor).toBe(bgColor)
    expect(result.system.textColor).toBe(textColor)
  })

  test('config is undefined when no config is provided', () => {
    const result = defineSystem({ bgColor })

    expect(result.config).toBeUndefined()
  })

  test('config contains breakpoints when provided', () => {
    const result = defineSystem(
      { bgColor },
      { breakpoints: { __breakpoints: { sm: 640, md: 768 } } },
    )

    expect(result.config).toEqual({
      breakpoints: { __breakpoints: { sm: 640, md: 768 } },
    })
  })

  describe('exec() basic token resolution', () => {
    test('resolves token values through token configs', () => {
      const { exec } = defineSystem({ bgColor, textColor })

      const result = exec(
        { tokens: {}, useClassName: false },
        { bgColor: 'primary', textColor: 'black' },
      )

      expect(result.style).toEqual({
        backgroundColor: '#007bff',
        color: '#000',
      })
    })

    test('resolves a single token', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec(
        { tokens: {}, useClassName: false },
        { bgColor: 'secondary' },
      )

      expect(result.style).toEqual({
        backgroundColor: '#6c757d',
      })
    })
  })

  describe('exec() with className mode', () => {
    test('a responsive token breakpoint override becomes a class, not a chain', () => {
      const maxW = defineToken({
        values: ['gutter', '32'] as const,
        resolve: (value: string) => ({
          maxWidth: value === 'gutter' ? 'calc(100% - 2rem)' : '32rem',
        }),
      })
      const { exec } = defineSystem(
        { maxW },
        {
          breakpoints: { __breakpoints: { sm: 640 } },
          responsiveTokens: ['maxW'],
        },
      )
      const result = exec({ tokens: {}, useClassName: true }, {
        maxW: 'gutter',
        '@sm': { maxW: '32' },
      } as any)
      expect(result.className).toContain('maxW_gutter')
      expect(result.className).toContain('@sm:maxW_32')
      // no chain rides the inline style
      expect(result.style).toEqual({})
    })

    test('a responsive pair naming an undeclared condition is refused when the system is defined', () => {
      const maxW = defineToken({
        values: ['gutter', '32'] as const,
        resolve: (value: string) => ({ maxWidth: value }),
      })
      expect(() =>
        defineSystem(
          { maxW },
          {
            breakpoints: { __breakpoints: { sm: 640 } },
            // @ts-expect-error — 'md' is not a declared condition
            responsiveTokens: { maxW: ['md'] },
          },
        ),
      ).toThrow(
        "Toned: responsiveTokens.maxW names 'md', which is not a declared condition. Declared: 'sm'",
      )
    })

    test('an un-opted token keeps the breakpoint chain', () => {
      const maxW = defineToken({
        values: ['gutter', '32'] as const,
        resolve: (value: string) => ({
          maxWidth: value === 'gutter' ? 'calc(100% - 2rem)' : '32rem',
        }),
      })
      const { exec } = defineSystem(
        { maxW },
        { breakpoints: { __breakpoints: { sm: 640 } } },
      )
      const result = exec({ tokens: {}, useClassName: true }, {
        maxW: 'gutter',
        '@sm': { maxW: '32' },
      } as any)
      const style = result.style as Record<string, unknown>
      expectConditions(
        style,
        'maxWidth',
        ['--media-sm'],
        ['calc(100% - 2rem)', '32rem'],
      )
    })

    test('generates className strings for known token values', () => {
      const { exec } = defineSystem({ bgColor, textColor })

      const result = exec(
        { tokens: {}, useClassName: true },
        { bgColor: 'primary', textColor: 'white' },
      )

      expect(result.className).toContain('bgColor_primary')
      expect(result.className).toContain('textColor_white')
      // In className mode, known values should not appear in style
      expect(result.style).toEqual({})
    })

    test('falls back to style resolution for unknown values when useClassName is false', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec(
        { tokens: {}, useClassName: false },
        { bgColor: 'primary' },
      )

      expect(result.style).toEqual({ backgroundColor: '#007bff' })
    })
  })

  describe('exec() with style pass-through', () => {
    test('passes raw style objects through', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        style: { opacity: 0.5, zIndex: 10 },
      } as any)

      expect(result.style).toEqual({ opacity: 0.5, zIndex: 10 })
    })

    test('merges style with resolved tokens', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        bgColor: 'primary',
        style: { opacity: 0.5 },
      } as any)

      expect(result.style).toEqual({
        backgroundColor: '#007bff',
        opacity: 0.5,
      })
    })
  })

  describe('exec() with className pass-through', () => {
    test('appends className strings', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        className: 'custom-class',
      } as any)

      expect(result.className).toContain('custom-class')
    })

    test('combines token classNames with custom className', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: true }, {
        bgColor: 'primary',
        className: 'extra',
      } as any)

      expect(result.className).toContain('bgColor_primary')
      expect(result.className).toContain('extra')
    })
  })

  describe('exec() nested pseudo blocks and $ keys', () => {
    // The stylesheet path pre-flattens nested pseudo blocks; exec flattens
    // them itself, so t() carries pseudo and breakpoint blocks too.
    test('a nested : block builds the pseudo chain', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        ':hover': { bgColor: 'secondary' },
        bgColor: 'primary',
      } as any)

      expectConditions(
        result.style,
        'backgroundColor',
        ['--toned_hover'],
        ['#007bff', '#6c757d'],
      )
    })

    test('keys starting with $ are ignored', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        $variant: 'large',
        bgColor: 'primary',
      } as any)

      expect(result.style).toEqual({ backgroundColor: '#007bff' })
    })

    test('a nested : block chains while $ keys stay ignored', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        ':focus': { bgColor: 'secondary' },
        $size: 'lg',
        bgColor: 'primary',
      } as any)

      expectConditions(
        result.style,
        'backgroundColor',
        ['--toned_focus'],
        ['#007bff', '#6c757d'],
      )
    })
  })

  describe('exec() skips falsy values', () => {
    test('undefined values are skipped', () => {
      const { exec } = defineSystem({ bgColor, textColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        bgColor: 'primary',
        textColor: undefined,
      } as any)

      expect(result.style).toEqual({ backgroundColor: '#007bff' })
    })
  })

  describe('exec() CSS variable mode output', () => {
    test('generates CSS variable fallback chains for breakpoint overrides', () => {
      const { exec } = defineSystem(
        {
          bgColor: defineToken({
            values: ['primary', 'secondary'] as const,
            resolve: (v) => ({
              backgroundColor: v === 'primary' ? '#007bff' : '#6c757d',
            }),
          }),
        },
        {
          breakpoints: { __breakpoints: { sm: 640, md: 768 } },
        },
      )

      const result = exec({ tokens: {}, useClassName: false }, {
        bgColor: 'primary',
        '@sm_bgColor': 'secondary',
      } as any)

      expectConditions(
        result.style,
        'backgroundColor',
        ['--media-sm'],
        ['#007bff', '#6c757d'],
      )
    })

    test('generates fallback chains for multiple breakpoints sorted by size', () => {
      const { exec } = defineSystem(
        {
          bgColor: defineToken({
            values: ['primary', 'secondary', 'danger'] as const,
            resolve: (v) => ({
              backgroundColor:
                v === 'primary'
                  ? '#007bff'
                  : v === 'secondary'
                    ? '#6c757d'
                    : '#dc3545',
            }),
          }),
        },
        {
          breakpoints: { __breakpoints: { sm: 640, md: 768 } },
        },
      )

      const result = exec({ tokens: {}, useClassName: false }, {
        bgColor: 'primary',
        '@sm_bgColor': 'secondary',
        '@md_bgColor': 'danger',
      } as any)

      expectConditions(
        result.style,
        'backgroundColor',
        ['--media-sm', '--media-md'],
        ['#007bff', '#6c757d', '#dc3545', '#dc3545'],
      )
    })

    test('root-level @breakpoint in stylesheet is type-safe', () => {
      const bgColor = defineToken({
        values: ['primary', 'secondary'] as const,
        resolve: (v) => ({
          backgroundColor: v === 'primary' ? '#007bff' : '#6c757d',
        }),
      })

      const paddingX = defineToken({
        values: [1, 2, 3, 4] as const,
        resolve: (v) => ({ paddingLeft: v * 4, paddingRight: v * 4 }),
      })

      const { stylesheet } = defineSystem(
        { bgColor, paddingX },
        { breakpoints: { __breakpoints: { sm: 640, md: 768 } } },
      )

      // This should compile without type errors:
      // root-level '@md' targeting elements with token values
      const styles = stylesheet({
        container: { bgColor: 'primary', paddingX: 2 },
        label: { bgColor: 'secondary' },
        '@md': {
          container: { paddingX: 4 },
          label: { bgColor: 'primary' },
        },
        '@sm': {
          container: { paddingX: 3 },
        },
      })

      // The stylesheet should exist (types compiled without error)
      expect(styles).toBeDefined()
    })

    test('does not produce CSS variable output when no breakpoints are configured', () => {
      const { exec } = defineSystem({
        bgColor: defineToken({
          values: ['primary', 'secondary'] as const,
          resolve: (v) => ({
            backgroundColor: v === 'primary' ? '#007bff' : '#6c757d',
          }),
        }),
      })

      const result = exec({ tokens: {}, useClassName: false }, {
        bgColor: 'primary',
        '@sm_bgColor': 'secondary',
      } as any)

      // Without breakpoints config, @-prefixed keys are consumed but no variable chain is generated
      expect(result.style).toEqual({ backgroundColor: '#007bff' })
    })
  })

  describe('t() deep-merges style across arguments', () => {
    test('canonical, legacy and composed raw styles retain fields in argument order', () => {
      const { t } = defineSystem({ bgColor })
      const base = t({ bgColor: 'primary', $style: { opacity: 0.5 } })
      const composed = t(
        base,
        { $style: { minHeight: 24, opacity: 0.7 } },
        { style: { minHeight: 32 } },
      )

      expect(composed.style).toEqual({
        backgroundColor: '#007bff',
        opacity: 0.7,
        minHeight: 32,
      })
      expect(base.style).toEqual({
        backgroundColor: '#007bff',
        opacity: 0.5,
      })
      expect(
        t({ style: { opacity: 0.5 } }, { $style: { opacity: 1 } }).style,
      ).toEqual({ opacity: 1 })
    })

    test('getters resolve current installed tokens while exec uses only explicit tokens', () => {
      const previous = { ...getConfig() }
      let theme = { ink: 'red' }
      let reads = 0
      const ui = defineSystem({
        ink: defineToken({
          values: ['text'],
          resolve: (_value, tokens) => ({ color: tokens['ink'] }),
        }),
      })
      try {
        setConfig({
          platform: 'native',
          useClassName: false,
          getTokens: () => {
            reads++
            return theme
          },
        })
        const bag = ui.t({ ink: 'text' })
        const composed = ui.t(bag, { $style: { opacity: 0.5 } })
        expect(reads).toBe(0)
        expect(composed.style).toEqual({ color: 'red', opacity: 0.5 })
        theme = { ink: 'blue' }
        expect(composed.style).toEqual({ color: 'blue', opacity: 0.5 })
        void composed.className
        expect(reads).toBe(3)
        const beforeExplicit = reads
        expect(
          ui.exec(
            { tokens: { ink: 'green' }, platform: 'native' },
            { ink: 'text' },
          ).style,
        ).toEqual({ color: 'green' })
        expect(reads).toBe(beforeExplicit)
        expect(composed.style).toEqual({ color: 'blue', opacity: 0.5 })
      } finally {
        setConfig(previous)
      }
    })

    test('combines style objects from multiple arguments', () => {
      const { t } = defineSystem({ bgColor })

      const result = t(
        { style: { backgroundColor: 'yellow' } },
        { style: { color: 'magenta' } },
      )

      expect(result.style).toEqual({
        backgroundColor: 'yellow',
        color: 'magenta',
      })
    })

    test('later arguments override earlier ones for the same property', () => {
      const { t } = defineSystem({ bgColor })

      const result = t(
        { style: { backgroundColor: 'yellow', color: 'red' } },
        { style: { color: 'magenta' } },
      )

      expect(result.style).toEqual({
        backgroundColor: 'yellow',
        color: 'magenta',
      })
    })

    test('merges style alongside resolved tokens', () => {
      const { t } = defineSystem({ bgColor })

      const result = t(
        { bgColor: 'primary', style: { opacity: 0.5 } },
        { style: { color: 'magenta' } },
      )

      expect(result.style).toEqual({
        backgroundColor: '#007bff',
        opacity: 0.5,
        color: 'magenta',
      })
    })

    test('passes a single argument through unchanged', () => {
      const { t } = defineSystem({ bgColor })

      const result = t({ style: { color: 'magenta' } })

      expect(result.style).toEqual({ color: 'magenta' })
    })
  })

  describe('exec() pseudo-state raw style precedence', () => {
    test('raw style in a pseudo builds a var fallback chain', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        style: { cursor: 'pointer' },
        ':hover_style': { cursor: 'grab' },
      } as any)

      expectConditions(
        result.style,
        'cursor',
        ['--toned_hover'],
        ['pointer', 'grab'],
      )
    })

    test('raw style deterministically overrides a token for the same CSS property, regardless of key order', () => {
      const { exec } = defineSystem({ textColor })

      const run = (styleFirst: boolean) => {
        const input = styleFirst
          ? {
              textColor: 'white',
              ':hover_style': { color: 'red' },
              ':hover_textColor': 'black',
            }
          : {
              textColor: 'white',
              ':hover_textColor': 'black',
              ':hover_style': { color: 'red' },
            }
        return exec({ tokens: {}, useClassName: false }, input as any)
          .style as AnyStyle
      }

      for (const styleFirst of [false, true]) {
        const style = run(styleFirst)
        expectConditions(style, 'color', ['--toned_hover'], ['#fff', 'red'])
      }
    })

    test('token-only pseudo overrides preserve resting and active values', () => {
      const { exec } = defineSystem({ bgColor })

      const result = exec({ tokens: {}, useClassName: false }, {
        bgColor: 'primary',
        ':hover_bgColor': 'secondary',
      } as any).style as AnyStyle

      expectConditions(
        result,
        'backgroundColor',
        ['--toned_hover'],
        ['#007bff', '#6c757d'],
      )
    })
  })

  describe('per-platform token resolve (§4)', () => {
    // A token whose resolve branches on the platform carried in the context —
    // box-shadow on web, RN shadow* props on native. This is the one core-side
    // affordance the bound-layer spec asks for (elevation, gradients, etc.).
    const elevation = defineToken({
      values: ['sm'] as const,
      resolve: (_v, _tokens, ctx) =>
        ctx?.platform === 'native'
          ? { shadowRadius: 4, shadowOpacity: 0.2 }
          : { boxShadow: '0 1px 4px rgba(0,0,0,0.2)' },
    })

    test('web platform resolves to box-shadow', () => {
      const { exec } = defineSystem({ elevation })
      const style = exec(
        { tokens: {}, useClassName: false, platform: 'web' },
        { elevation: 'sm' },
      ).style as AnyStyle
      expect(style['boxShadow']).toBe('0 1px 4px rgba(0,0,0,0.2)')
      expect(style['shadowRadius']).toBeUndefined()
    })

    test('native platform resolves to shadow* props', () => {
      const { exec } = defineSystem({ elevation })
      const style = exec(
        { tokens: {}, useClassName: false, platform: 'native' },
        { elevation: 'sm' },
      ).style as AnyStyle
      expect(style['shadowRadius']).toBe(4)
      expect(style['shadowOpacity']).toBe(0.2)
      expect(style['boxShadow']).toBeUndefined()
    })
  })
})

describe('exec() chain fidelity (css pseudo mode, className on)', () => {
  type AnyStyle = Record<string, any>

  const shadowStep = defineToken({
    values: ['rest'] as const,
    resolve: () => ({ boxShadow: '0 1px 2px 0 #000' }),
  })
  const ring = defineToken({
    values: ['focus'] as const,
    resolve: () => ({ boxShadow: '0 0 0 3px #f00' }),
  })
  const borderColor = defineToken({
    values: ['input'] as const,
    resolve: () => ({ borderColor: 'var(--input)' }),
    alphaChannel: ['borderColor'],
  })

  test('a resting value on ANOTHER token survives as the chain fallback', () => {
    // In className mode the resting box-shadow is an atomic class, so the
    // chain built for the state override must dig it out of the OTHER base
    // token — without that, the resting paint vanishes the moment any state
    // override touches the property (native-select lost its shadow-xs).
    const { exec } = defineSystem({ shadowStep, ring })
    const style = exec(
      { tokens: {}, useClassName: true },
      { shadowStep: 'rest', ':focus-visible_ring': 'focus' },
    ).style as AnyStyle
    expectConditions(
      style,
      'boxShadow',
      ['--toned_focus-visible'],
      ['0 1px 2px 0 #000', '0 0 0 3px #f00'],
    )
  })

  test('alpha-channel chain values carry the class-fidelity RCS wrapper', () => {
    // The atomic class paints rgb(from X r g b / calc(alpha * var(…, 1))).
    // The chain paints the same form for both the override and the resting
    // fallback, or the browser serializes the two a hair apart (a 1/255 alpha
    // shift on every hairline the drain touched). The override's alpha is its
    // own: an opaque colour is 1, whatever wash the rest sets.
    const { exec } = defineSystem({ borderColor })
    const style = exec(
      { tokens: {}, useClassName: true },
      { borderColor: 'input', ':focus-visible_borderColor': 'input' },
    ).style as AnyStyle
    const wrapped =
      'rgb(from var(--input) r g b / calc(alpha * var(--toned-alpha-border-color, 1)))'
    expectConditions(
      style,
      'borderColor',
      ['--toned_focus-visible'],
      [wrapped, 'rgb(from var(--input) r g b / calc(alpha * 1))'],
    )
  })

  test("a condition's opaque colour stays opaque under a washed resting colour", () => {
    // The resting class sets the wash parameter; a condition that names a
    // colour without one paints it at full strength, as CSS would.
    const { exec } = defineSystem({ borderColor })
    const style = exec(
      { tokens: {}, useClassName: true },
      { borderColor: 'input/50', ':focus-visible_borderColor': 'input' },
    ).style as AnyStyle
    expect(JSON.stringify(style)).toContain(
      'rgb(from var(--input) r g b / calc(alpha * 1))',
    )
  })
})

describe('exec() media chains without a resting value', () => {
  const makeSystem = () =>
    defineSystem(
      {
        maxWidth: defineToken({
          values: ['s', 'l'] as const,
          resolve: (v) => ({ maxWidth: v === 's' ? '20rem' : '40rem' }),
        }),
      },
      { breakpoints: { __breakpoints: { sm: 640, md: 768 } } },
    )

  test('a media-only prop ends its chain in revert-layer, yielding the cascade below', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      '@md_maxWidth': 'l',
    } as any)

    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'maxWidth',
      ['--media-md'],
      ['revert-layer', '40rem'],
    )
    // css-hooks' trick: with every condition off the declaration rolls back
    // past the style attribute, so a resting ATOMIC CLASS for the property
    // still applies. (The open-ended chain this replaces computed to unset,
    // stomping it; resolving the missing base through a unit before that
    // produced calc(NaN), which computes to 0 and collapsed layouts.)
    expect(String(style['maxWidth'])).toContain('revert-layer')
    expect(JSON.stringify(style)).not.toContain('NaN')
  })

  test('a nested breakpoint BLOCK (the t() path) reaches the chain', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      maxWidth: 's',
      '@md': { maxWidth: 'l' },
    } as any)

    const style = result.style as Record<string, unknown>
    expectConditions(style, 'maxWidth', ['--media-md'], ['20rem', '40rem'])
  })

  test('a nested pseudo BLOCK (the t() path) reaches the pseudo chain', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      maxWidth: 's',
      ':hover': { maxWidth: 'l' },
    } as any)

    const style = result.style as Record<string, unknown>
    expectConditions(style, 'maxWidth', ['--toned_hover'], ['20rem', '40rem'])
  })
})

describe('compound state+pseudo keys (css chain mode)', () => {
  const makeSystem = () =>
    defineSystem(
      {
        bgColor: defineToken({
          values: ['a', 'b', 'c', 'd'] as const,
          resolve: (v) => ({ backgroundColor: `#${v}` }),
        }),
      },
      { states: { open: "[data-state='open']" } },
    )

  test("':open:hover' emits a var guarded by BOTH space toggles", () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      bgColor: 'a',
      ':open:hover': { bgColor: 'b' },
    } as any)
    expectConditions(
      result.style,
      'backgroundColor',
      ['--toned_open', '--toned_hover'],
      ['#a', '#a', '#a', '#b'],
    )
  })

  test('a compound sits OUTSIDE its constituents in the chain', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      bgColor: 'a',
      ':hover': { bgColor: 'b' },
      ':open': { bgColor: 'c' },
      ':open:hover': { bgColor: 'd' },
    } as any)
    expectConditions(
      result.style,
      'backgroundColor',
      ['--toned_hover', '--toned_open'],
      ['#a', '#b', '#c', '#d'],
    )
  })

  test('compound in the raw `style` escape rides the same guards', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      ':open:hover': { style: { outlineOffset: '2px' } },
    } as any)
    expectConditions(
      result.style,
      'outlineOffset',
      ['--toned_open', '--toned_hover'],
      [undefined, undefined, undefined, '2px'],
    )
  })
})

describe('container-condition chains', () => {
  const makeCqSystem = () =>
    defineSystem(
      {
        maxWidth: defineToken({
          values: ['s', 'm', 'l'] as const,
          resolve: (v) => ({
            maxWidth: v === 's' ? '20rem' : v === 'm' ? '30rem' : '40rem',
          }),
        }),
      },
      {
        breakpoints: { __breakpoints: { md: 768 } },
        containers: { 'field-group': { md: '28rem' } },
      },
    )

  test('an @name/step key chains against the --cq toggle', () => {
    const { exec } = makeCqSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      maxWidth: 's',
      '@field-group/md_maxWidth': 'l',
    } as any)

    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'maxWidth',
      ['--cq-field-group-md'],
      ['20rem', '40rem'],
    )
  })

  test('a container condition wins OUTERMOST over a media condition', () => {
    const { exec } = makeCqSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      maxWidth: 's',
      '@md_maxWidth': 'l',
      '@field-group/md_maxWidth': 'm',
    } as any)

    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'maxWidth',
      ['--media-md', '--cq-field-group-md'],
      ['20rem', '40rem', '30rem', '30rem'],
    )
  })

  test('a container-only prop ends its chain in revert-layer', () => {
    const { exec } = makeCqSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      '@field-group/md_maxWidth': 'l',
    } as any)

    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'maxWidth',
      ['--cq-field-group-md'],
      ['revert-layer', '40rem'],
    )
  })

  test('container overrides never take the responsive-class path', () => {
    const system = defineSystem(
      {
        maxWidth: defineToken({
          values: ['s', 'l'] as const,
          resolve: (v) => ({ maxWidth: v === 's' ? '20rem' : '40rem' }),
        }),
      },
      {
        breakpoints: { __breakpoints: { md: 768 } },
        containers: { 'field-group': { md: '28rem' } },
        responsiveTokens: ['maxWidth'],
      },
    )
    const result = system.exec({ tokens: {}, useClassName: true }, {
      maxWidth: 's',
      '@field-group/md_maxWidth': 'l',
    } as any)

    // There is no `@container` atomic class to fall back on — the override
    // must ride the chain even for an opted, enumerated token.
    expect(result.className ?? '').not.toContain('field-group')
    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'maxWidth',
      ['--cq-field-group-md'],
      ['20rem', '40rem'],
    )
  })
})

describe('condition algebra chains (css mode)', () => {
  const makeSystem = () =>
    defineSystem(
      {
        display: defineToken({
          values: ['none', 'flex', 'grid', 'block'] as const,
          resolve: (v) => ({ display: v }),
        }),
      },
      {
        breakpoints: { __breakpoints: { md: 768 } },
        containers: { card: { sm: 320 } },
      },
    )

  test('a negated condition guards on the -not complement toggle', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      '@!card/>=400_display': 'none',
    } as any)
    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'display',
      ['--cq-card-gte400-not'],
      ['revert-layer', 'none'],
    )
  })

  test('an AND condition guards on the product of its toggles', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      display: 'none',
      '@md&card/>=400_display': 'flex',
    } as any)
    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'display',
      ['--media-md', '--cq-card-gte400'],
      ['none', 'none', 'none', 'flex'],
    )
  })

  test('an OR condition selects the value when either branch matches', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      display: 'none',
      '@md|card/>=400_display': 'flex',
    } as any)
    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'display',
      ['--media-md', '--cq-card-gte400'],
      ['none', 'flex', 'flex', 'flex'],
    )
  })

  test('algebraic conditions sort AFTER the whole simple scale', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      display: 'none',
      '@!card/>=400_display': 'flex',
      '@md_display': 'grid',
      '@card/sm_display': 'block',
    } as any)
    const style = result.style as Record<string, unknown>
    expectConditions(
      style,
      'display',
      ['--media-md', '--cq-card-sm', '--cq-card-gte400-not'],
      ['none', 'grid', 'block', 'block', 'flex', 'flex', 'flex', 'flex'],
    )
  })

  test('an undeclared container name warns and DROPS the override', () => {
    const { exec } = makeSystem()
    const result = exec({ tokens: {}, useClassName: false }, {
      display: 'none',
      '@nope/>=400_display': 'flex',
    } as any)
    const style = result.style as Record<string, unknown>
    expect(style['display']).toBe('none')
    expect(Object.keys(style).some((k) => k.includes('nope'))).toBe(false)
  })

  test('the dropped condition is named beside the declared ones', () => {
    resetWarnings()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      makeSystem().exec({ tokens: {}, useClassName: false }, {
        display: 'none',
        '@nope/sm_display': 'flex',
      } as any)
      expect(warn.mock.calls.map((call) => String(call[0]))).toContain(
        "[toned] undeclared container condition '@nope/sm' is dropped; declared media: '@md'; declared containers: '@card/sm'",
      )
    } finally {
      warn.mockRestore()
    }
  })
})
