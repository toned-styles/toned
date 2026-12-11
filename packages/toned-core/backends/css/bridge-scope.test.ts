/**
 * A pseudo-element bridge styles only the elements that set it. Some pseudo
 * elements change the page by being matched at all: any `::-webkit-scrollbar`
 * rule that matches an element turns its scrollbar into a custom one, so a
 * rule on every toned element (`._::-webkit-scrollbar`, even one whose value
 * steps aside) gives the page's root a blank 16px track in place of the
 * system's overlay scrollbar. The reader therefore sits on the setter: a
 * token value's atomic class, or the marker class a part that writes the
 * parameter (`$bridge`) carries.
 */
import { describe, expect, it } from 'vitest'

import { compilePlan } from '../../core/plan.ts'
import { generate } from '../../dom/generate.ts'
import { defineSystem, defineToken } from '../../system/definers.ts'
import { bridgeVarName } from '../../utils/css.ts'
import { resolveCssPlan } from './plan.ts'

const bridges = {
  scrollbar: { selector: '::-webkit-scrollbar', properties: ['display'] },
  placeholder: { selector: '::placeholder', properties: ['color'] },
} as const

const system = defineSystem({
  id: 'bs',
  tokens: {
    scrollbar: defineToken({
      values: ['hidden'] as const,
      resolve: () => ({ [bridgeVarName('scrollbar', 'display')]: 'none' }),
    }),
    overflowX: defineToken({
      values: ['auto'] as const,
      resolve: (overflowX: string) => ({ overflowX }),
    }),
  },
  conditions: { bridges },
})

const css = generate(system.system, { id: 'bs' })

describe('pseudo-element bridge scope', () => {
  it('writes no reader on the shared `_` marker', () => {
    expect(css).not.toMatch(/\._::-webkit-scrollbar/)
    expect(css).not.toMatch(/\._::placeholder/)
  })

  it("draws a token value's bridge on that value's own class", () => {
    expect(css).toMatch(
      /\.bs--scrollbar_hidden::-webkit-scrollbar\s*\{\s*display:\s*none/,
    )
  })

  it('marks a part that writes $bridge, and reads the parameter on that marker only', () => {
    const sheet = system.stylesheet({
      Rail: { overflowX: 'auto', $bridge: { scrollbar: { display: 'none' } } },
      Plain: { overflowX: 'auto' },
    } as never)
    const output = resolveCssPlan(compilePlan(system, sheet, 'web'), system, {})
    const classes = (part: string) => output[part]!.className!.split(' ')
    expect(classes('Rail')).toContain('bs--toned-b-scrollbar-display')
    expect(classes('Plain')).not.toContain('bs--toned-b-scrollbar-display')
    expect(output['Rail']!.style).toMatchObject({
      '--toned-b-scrollbar-display': 'none',
    })
    expect(css).toMatch(
      /\.bs--toned-b-scrollbar-display::-webkit-scrollbar\s*\{\s*display:\s*var\(--toned-b-scrollbar-display,\s*revert-layer\)/,
    )
  })
})
