import { describe, expect, it } from 'vitest'

import { buildStyles } from '../../build/index.ts'
import { compilePlan } from '../../core/plan.ts'
import { generate } from '../../dom/generate.ts'
import { createWebRenderer } from '../../server/index.ts'
import { defineSystem, defineToken } from '../../system/definers.ts'
import { resolveCssPlan } from './plan.ts'

const tokens = {
  content: defineToken({
    values: ['""', '"" / "Next"'],
    resolve: (content: string) => ({ content }),
  }),
  opacity: defineToken({
    values: [0, 0.35, 0.7, 1],
    resolve: (opacity: number) => ({ opacity }),
  }),
  cursor: defineToken({
    values: ['pointer', 'default'],
    resolve: (cursor: string) => ({ cursor }),
  }),
}

const system = defineSystem({
  id: 'sc',
  tokens,
  pseudoElements: ['scroll-button', 'scroll-marker', 'scroll-marker-group'],
  conditions: { media: { md: 768 } },
})

const resolve = (rules: object, on = system) =>
  resolveCssPlan(compilePlan(on, on.stylesheet(rules as never), 'web'), on, {})

describe('scroll pseudo elements', () => {
  it('a scroll button and its own states become marker classes and host parameters', () => {
    const root = resolve({
      Root: {
        '::scroll-button(*)': {
          content: '""',
          opacity: 0,
          ':disabled': { opacity: 0.35, cursor: 'default' },
        },
        '::scroll-button(right)': { content: '"" / "Next"' },
      },
    })['Root']!
    const classes = root.className!.split(' ')
    for (const marker of [
      'sc--toned-scroll-button-content',
      'sc--toned-scroll-button-opacity',
      'sc--toned-scroll-button--disabled-opacity',
      'sc--toned-scroll-button--disabled-cursor',
      'sc--toned-scroll-button-right-content',
    ])
      expect(classes).toContain(marker)
    expect(root.style['--sc-toned-scroll-button-opacity']).toBe('0')
    expect(root.style['--sc-toned-scroll-button--disabled-opacity']).toBe(
      '0.35',
    )
    expect(root.style['--sc-toned-scroll-button-right-content']).toBe(
      '"" / "Next"',
    )
    // The state's block sets only its own fields.
    expect(
      root.style['--sc-toned-scroll-button--disabled-content'],
    ).toBeUndefined()
  })

  it("a state's value whose condition is unmet falls back to the button's own", () => {
    const style = resolve({
      Root: {
        '::scroll-button(*)': {
          opacity: 0,
          ':hover': { '@md': { opacity: 1 } },
        },
      },
    })['Root']!.style
    expect(String(style['--sc-toned-scroll-button--hover-opacity'])).toMatch(
      /^var\(--sc-toned-rule-\d+-opacity, 0\)$/,
    )
  })

  it('a host state outside the block still reads the host', () => {
    const style = resolve({
      Root: {
        '::scroll-button(*)': { opacity: 0 },
        ':hover': { '::scroll-button(*)': { opacity: 1 } },
      },
    })['Root']!.style
    const guards = Object.entries(style)
      .filter(([name]) => name.startsWith('--sc-toned-rule-'))
      .map(([, value]) => String(value))
    expect(guards.some((g) => g.startsWith('var(--sc-toned_hover) 1'))).toBe(
      true,
    )
    expect(style['--sc-toned-scroll-button--hover-opacity']).toBeUndefined()
  })

  it('a scroll marker takes :target-current, and its group is a pseudo element of the scroller', () => {
    const output = resolve({
      Root: { '::scroll-marker-group': { opacity: 1 } },
      Item: {
        '::scroll-marker': {
          content: '""',
          opacity: 0.7,
          ':target-current': { opacity: 1 },
        },
      },
    })
    expect(
      output['Root']!.style['--sc-toned-scroll-marker-group-opacity'],
    ).toBe('1')
    expect(
      output['Item']!.style['--sc-toned-scroll-marker--target-current-opacity'],
    ).toBe('1')
  })

  it('generates rules that keep the selectors, in cascade order', () => {
    const css = generate(system.system, { id: 'sc' })
    const rule = (marker: string, selector: string, field: string) =>
      `.sc--toned-${marker}${selector}{${field}:var(--sc-toned-${marker})}`
    const base = css.indexOf(
      rule('scroll-button-opacity', '::scroll-button(*)', 'opacity'),
    )
    const right = css.indexOf(
      rule('scroll-button-right-opacity', '::scroll-button(right)', 'opacity'),
    )
    const hover = css.indexOf(
      rule(
        'scroll-button--hover-opacity',
        '::scroll-button(*):hover',
        'opacity',
      ),
    )
    const disabled = css.indexOf(
      rule(
        'scroll-button--disabled-opacity',
        '::scroll-button(*):disabled',
        'opacity',
      ),
    )
    for (const at of [base, right, hover, disabled])
      expect(at).toBeGreaterThan(-1)
    expect(base).toBeLessThan(right)
    expect(hover).toBeLessThan(disabled)
    expect(css).toContain(
      rule(
        'scroll-marker--target-current-opacity',
        '::scroll-marker:target-current',
        'opacity',
      ),
    )
    expect(css).toContain(
      rule('scroll-marker-group-opacity', '::scroll-marker-group', 'opacity'),
    )
  })

  it('a system that does not declare them generates none and refuses the blocks', () => {
    const plain = defineSystem({ id: 'scn', tokens })
    expect(generate(plain.system, { id: 'scn' })).not.toContain('scroll')
    expect(() =>
      plain.stylesheet({
        Root: { '::scroll-button(*)': { opacity: 0 } },
      } as never),
    ).toThrow(/'::scroll-button\(\*\)'.*pseudoElements: \['scroll-button'\]/)
  })

  it('refuses a state the pseudo element does not have, and a state on a direction', () => {
    expect(() =>
      system.stylesheet({
        Root: { '::scroll-marker': { ':disabled': { opacity: 0 } } },
      } as never),
    ).toThrow(/':disabled' inside '::scroll-marker'/)
    expect(() =>
      resolve({
        Root: { '::scroll-button(left)': { ':hover': { opacity: 1 } } },
      }),
    ).toThrow(/'::scroll-button\(left\)'.*'::scroll-button\(\*\)'/)
  })

  it('refuses a conditional state value a direction also sets, which CSS would not fall back from', () => {
    expect(() =>
      resolve({
        Root: {
          '::scroll-button(*)': { ':hover': { '@md': { opacity: 1 } } },
          '::scroll-button(left)': { opacity: 0.7 },
        },
      }),
    ).toThrow(/scroll-button\(\*\):hover.*opacity.*scroll-button\(left\)/)
  })

  it('the subset build keeps only the pairs its sheets use, and renders the same', () => {
    const sheet = system.stylesheet({
      Root: {
        '::scroll-button(*)': { opacity: 0, ':disabled': { opacity: 0.35 } },
      },
    } as never)
    const { css, manifest } = buildStyles(system, {
      subset: { sheets: [sheet] },
    })
    // The compiled part draws both in its own rules: no generic rule.
    expect(manifest.subset?.pseudoElements).toEqual([])
    expect(manifest.subset?.carriedPseudo).toEqual([
      'scroll-button--disabled:opacity',
      'scroll-button:opacity',
    ])
    expect(css).toContain('::scroll-button(*):disabled{opacity:0.35}')
    expect(css).not.toContain('toned-scroll-button')
    expect(css).not.toContain('::scroll-marker')
    // Compiled part classes replace inline styles (build/parts.test.ts).
    const atomsOnly = {
      ...manifest,
      subset: {
        ...manifest.subset!,
        pseudoElements: manifest.subset!.carriedPseudo!,
        carriedPseudo: [],
        parts: [],
      },
    }
    expect(
      createWebRenderer(system, { manifest: atomsOnly }).resolve(sheet),
    ).toEqual(resolveCssPlan(compilePlan(system, sheet, 'web'), system, {}))
  })
})
