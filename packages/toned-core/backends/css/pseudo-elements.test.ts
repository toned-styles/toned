import { describe, expect, it } from 'vitest'

import { buildStyles } from '../../build/index.ts'
import { compilePlan } from '../../core/plan.ts'
import { generate } from '../../dom/generate.ts'
import { createNativeRenderer, createWebRenderer } from '../../server/index.ts'
import { defineSystem, defineToken } from '../../system/definers.ts'
import { resolveCssPlan } from './plan.ts'

const system = defineSystem({
  id: 'pe',
  tokens: {
    position: defineToken({
      values: ['relative', 'absolute'],
      resolve: (position: string) => ({ position }),
    }),
    content: defineToken({
      values: ['""', '"+"'],
      resolve: (content: string) => ({ content }),
    }),
    opacity: defineToken({
      values: [0, 0.5, 1],
      resolve: (opacity: number) => ({ opacity }),
    }),
    inset: defineToken({
      values: [0, 'auto', new String()] as const,
      resolve: (inset: unknown) => ({ inset: String(inset) }),
    }),
  },
  conditions: { media: { md: 768 } },
})

const rules = {
  Root: {
    position: 'relative',
    '::after': { content: '""', position: 'absolute', inset: 0, opacity: 0 },
    '::before': { content: '"+"' },
    ':hover': { '::after': { opacity: 1 } },
    '@md': { '::after': { opacity: 0.5 } },
  },
  Label: { opacity: 1 },
}

const sheet = system.stylesheet(rules as never)

describe('pseudo-element blocks', () => {
  it('validate, and resolve onto the host as marker classes and custom properties', () => {
    const output = resolveCssPlan(compilePlan(system, sheet, 'web'), system, {})
    expect(Object.keys(output).sort()).toEqual(['Label', 'Root'])
    const root = output['Root']!
    const classes = root.className!.split(' ')
    expect(classes).toContain('pe--position_relative')
    for (const marker of [
      'pe--toned-after-content',
      'pe--toned-after-position',
      // A system with an id writes canonical longhands: inset is four sides.
      'pe--toned-after-top',
      'pe--toned-after-left',
      'pe--toned-after-opacity',
      'pe--toned-before-content',
    ])
      expect(classes).toContain(marker)
    // The pseudo element's values are host parameters, never host fields.
    expect(root.style['content']).toBeUndefined()
    expect(root.style['opacity']).toBeUndefined()
    expect(root.style['--pe-toned-after-content']).toBe('""')
    expect(root.style['--pe-toned-before-content']).toBe('"+"')
    expect(root.style['--pe-toned-after-position']).toBe('absolute')
    expect(root.style['--pe-toned-after-top']).toBe('0')
    // The conditions keep the host's meaning: the host's hover, the page's width.
    const opacity = String(root.style['--pe-toned-after-opacity'])
    expect(opacity).toMatch(
      /^var\(--pe-toned-rule-\d+-opacity, var\(--pe-toned-rule-\d+-opacity, 0\)\)$/,
    )
    const guards = Object.entries(root.style)
      .filter(([name]) => name.startsWith('--pe-toned-rule-'))
      .map(([, value]) => String(value))
    expect(
      guards.some((guard) => guard.startsWith('var(--pe-toned_hover) 1')),
    ).toBe(true)
    expect(
      guards.some((guard) => guard.startsWith('var(--pe-media-md) 0.5')),
    ).toBe(true)
  })

  it("a field set only under a condition falls back to no value, not to the parent's", () => {
    // A custom property set to revert-layer with no layer under it inherits:
    // the pseudo element would take the parent's ::after value instead of
    // its own initial one. The guaranteed-invalid value steps aside instead.
    const output = resolveCssPlan(
      compilePlan(
        system,
        system.stylesheet({
          Root: { ':hover': { '::after': { opacity: 1 } } },
        } as never),
        'web',
      ),
      system,
      {},
    )
    expect(String(output['Root']!.style['--pe-toned-after-opacity'])).toMatch(
      /^var\(--pe-toned-rule-\d+-opacity, initial\)$/,
    )
  })

  it('a compound condition keeps its predicate parameters on the host', () => {
    const output = resolveCssPlan(
      compilePlan(
        system,
        system.stylesheet({
          Root: {
            '::after': { opacity: 0 },
            '@md': { ':hover': { '::after': { opacity: 1 } } },
          },
        } as never),
        'web',
      ),
      system,
      {},
    )
    const style = output['Root']!.style
    const predicates = Object.entries(style).filter(([name]) =>
      name.startsWith('--pe-toned-predicate-'),
    )
    expect(predicates.map(([, value]) => String(value))).toContainEqual(
      expect.stringMatching(
        /var\(--pe-media-md\).*var\(--pe-toned_hover\)|var\(--pe-toned_hover\).*var\(--pe-media-md\)/,
      ),
    )
    const guard = Object.entries(style).find(([name]) =>
      name.startsWith('--pe-toned-rule-'),
    )
    expect(String(guard?.[1])).toMatch(/^var\(--pe-toned-predicate-[\w-]+\) 1$/)
  })

  it('a runtime-input token with no listed values still names its fields', () => {
    const dynamic = defineSystem({
      id: 'ped',
      tokens: {
        range: defineToken({
          values: [] as unknown as readonly string[],
          dynamic: 'string',
          resolve: (value: string) => ({ animationRange: value }),
        }),
        size: defineToken({
          values: [] as unknown as readonly number[],
          dynamic: 'number',
          resolve: (value: number) => ({ width: `${value}px` }),
        }),
      },
    })
    const output = resolveCssPlan(
      compilePlan(
        dynamic,
        dynamic.stylesheet({
          Root: { '::after': { range: '0 36svh', size: 4 } },
        } as never),
        'web',
      ),
      dynamic,
      {},
    )
    expect(output['Root']!.style['--ped-toned-after-animation-range']).toBe(
      '0 36svh',
    )
    expect(output['Root']!.style['--ped-toned-after-width']).toBe('4px')
    const css = generate(dynamic.system, { id: 'ped' })
    expect(css).toContain(
      '.ped--toned-after-animation-range::after{animation-range:var(--ped-toned-after-animation-range)}',
    )
  })

  it('generates one rule per pseudo element and field that reads the host parameter', () => {
    const css = generate(system.system, { id: 'pe' })
    expect(css).toContain(
      '.pe--toned-after-content::after{content:var(--pe-toned-after-content)}',
    )
    expect(css).toContain(
      '.pe--toned-before-opacity::before{opacity:var(--pe-toned-before-opacity)}',
    )
    expect(css).toContain(
      '.pe--toned-after-left::after{left:var(--pe-toned-after-left)}',
    )
  })

  it('renders the same through the server renderer', () => {
    const { manifest } = buildStyles(system, { sheets: [sheet] })
    const rendered = createWebRenderer(system, { manifest }).resolve(sheet)
    expect(rendered).toEqual(
      resolveCssPlan(compilePlan(system, sheet, 'web'), system, {}),
    )
  })

  it('a CSS-wide keyword reaches the pseudo element as itself, not through a parameter', () => {
    // A keyword in a custom property is the custom property's own keyword:
    // `--x: inherit` inherits the parent's `--x`, and `var(--x)` then computes
    // to unset. The keyword gets its own marker, whose rule writes it whole.
    const kw = defineSystem({
      id: 'pek',
      tokens: {
        content: defineToken({
          values: ['""'],
          resolve: (content: string) => ({ content }),
        }),
        radius: defineToken({
          values: [0, 'inherit'] as const,
          resolve: (radius: unknown) => ({ borderRadius: radius }),
        }),
      },
    })
    const kwSheet = kw.stylesheet({
      Root: { radius: 0, '::after': { content: '""', radius: 'inherit' } },
    } as never)
    const root = resolveCssPlan(compilePlan(kw, kwSheet, 'web'), kw, {})[
      'Root'
    ]!
    const classes = root.className!.split(' ')
    expect(classes).toContain('pek--toned-after-border-radius--inherit')
    expect(classes).not.toContain('pek--toned-after-border-radius')
    expect(root.style['--pek-toned-after-border-radius']).toBeUndefined()
    const rule =
      '.pek--toned-after-border-radius--inherit::after{border-radius:inherit}'
    expect(generate(kw.system, { id: 'pek' })).toContain(rule)
    const { css, manifest } = buildStyles(kw, { subset: { sheets: [kwSheet] } })
    expect(css).toContain(rule)
    expect(css).not.toContain('--toned-before-border-radius--inherit')
    // A compiled part keeps the keyword marker on the element.
    const rendered = createWebRenderer(kw, { manifest }).resolve(kwSheet)
    expect(
      (rendered as Record<string, { className?: string }>)[
        'Root'
      ]!.className!.split(' '),
    ).toContain('pek--toned-after-border-radius--inherit')
  })

  it('a keyword under a condition on a pseudo element is refused', () => {
    const kw = defineSystem({
      id: 'pek2',
      tokens: {
        radius: defineToken({
          values: [0, 'inherit'] as const,
          resolve: (radius: unknown) => ({ borderRadius: radius }),
        }),
      },
    })
    expect(() =>
      resolveCssPlan(
        compilePlan(
          kw,
          kw.stylesheet({
            Root: {
              '::after': { radius: 0 },
              ':hover': { '::after': { radius: 'inherit' } },
            },
          } as never),
          'web',
        ),
        kw,
        {},
      ),
    ).toThrow(/sets borderRadius: 'inherit' under a condition/)
  })

  it('a pseudo element inside a pseudo element is refused', () => {
    expect(() =>
      resolveCssPlan(
        compilePlan(
          system,
          system.stylesheet({
            Root: { '::after': { '::before': { content: '""' } } },
          } as never),
          'web',
        ),
        system,
        {},
      ),
    ).toThrow(/'::before' inside '::after' of Root/)
  })

  it('a native host draws no pseudo element', () => {
    const native = defineSystem({
      id: 'pen',
      targets: ['web', 'native'],
      tokens: {
        opacity: defineToken({
          values: [0, 1],
          resolve: (opacity: number) => ({ opacity }),
        }),
      },
    })
    const nativeSheet = native.stylesheet({
      Root: { opacity: 1, '::after': { opacity: 0 } },
    } as never)
    const output = createNativeRenderer(native, { tokens: {} }).resolve(
      nativeSheet,
    )
    expect(Object.keys(output)).toEqual(['Root'])
    expect(JSON.stringify(output)).not.toContain('after')
  })
})
