import { describe, expect, it } from 'vitest'

import { defineSystem, defineToken } from '../system/definers.ts'
import { buildStyles } from './index.ts'

const system = (color: string) =>
  defineSystem({
    id: 'vars',
    tokens: {
      '--deep': defineToken({
        values: ['#a85a3e'],
        resolve: (deep: string) => ({ '--deep': deep }),
      }),
      textColor: defineToken({
        values: [color],
        resolve: (color: string) => ({ color }),
      }),
    },
  })

describe('a namespaced build reads only the variables it declares', () => {
  it('builds a var() the system declares, or one with a fallback', () => {
    expect(() => buildStyles(system('var(--deep)'))).not.toThrow()
    expect(() => buildStyles(system('var(--nope, #111)'))).not.toThrow()
    expect(() => buildStyles(system('var(--deep, #111)'))).not.toThrow()
  })

  it('refuses a var() that would be renamed into nothing', () => {
    expect(() => buildStyles(system('var(--deep, var(--ink))'))).toThrow(
      /'--ink'.*'--vars-ink'.*externalCssVariables/,
    )
  })
})
