/**
 * The page's `@keyframes` and the `animation` declarations that run them, as
 * the brand's `defineAnimations` entries.
 *
 * One brand animation per keyframes name and the timing that shapes the
 * motion (easing, iterations, direction, fill). Duration and delay stay with
 * the element: a use that runs the same motion slower or later is the same
 * animation with the `duration` and `delay` tokens beside it. Reduced motion
 * is read from the page: an animation the page stops under
 * `prefers-reduced-motion: reduce` gets `reducedMotion: 'none'`, any other
 * keeps running, as it did.
 *
 * @module import/animations
 */
import type { SourceDeclaration, SourceRule } from './css.ts'
import { camel, words } from './values.ts'
import type { Outcome, Use } from './vocabulary.ts'

export interface ParsedAnimation {
  name: string
  duration?: number
  delay?: number
  easing?: string
  iterations?: number | 'infinite'
  direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse'
  fillMode?: 'none' | 'forwards' | 'backwards' | 'both'
}

export interface BrandAnimation {
  keyframes: Record<string, Record<string, string>>
  duration?: number
  easing?: string
  iterations?: number | 'infinite'
  direction?: ParsedAnimation['direction']
  fillMode?: ParsedAnimation['fillMode']
  reducedMotion: 'none' | 'keep'
}

const EASING =
  /^(linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|(cubic-bezier|steps|linear)\(.*\))$/
const DIRECTION = /^(normal|reverse|alternate|alternate-reverse)$/
const FILL = /^(none|forwards|backwards|both)$/
const REDUCED = /prefers-reduced-motion:\s*reduce/

const time = (part: string): number | undefined => {
  const match = /^(-?[\d.]+)(m?s)$/.exec(part)
  if (!match) return undefined
  const value = Number(match[1])
  return match[2] === 's' ? Math.round(value * 1000) : value
}

/** One `animation` shorthand; undefined for a list or a part it cannot place. */
export function parseAnimation(value: string): ParsedAnimation | undefined {
  if (/,(?![^(]*\))/.test(value)) return undefined
  const out: Partial<ParsedAnimation> = {}
  for (const part of words(value)) {
    const ms = time(part)
    if (ms !== undefined) {
      if (out.duration === undefined) out.duration = ms
      else if (out.delay === undefined) out.delay = ms
      else return undefined
    } else if (EASING.test(part) && out.easing === undefined) out.easing = part
    else if (part === 'infinite' || /^[\d.]+$/.test(part))
      out.iterations = part === 'infinite' ? 'infinite' : Number(part)
    else if (DIRECTION.test(part) && out.direction === undefined)
      out.direction = part as ParsedAnimation['direction']
    else if (FILL.test(part) && out.fillMode === undefined && part !== 'none')
      out.fillMode = part as ParsedAnimation['fillMode']
    else if (/^(running|paused)$/.test(part)) return undefined
    else if (/^[a-zA-Z_][\w-]*$/.test(part) && out.name === undefined)
      out.name = part
    else return undefined
  }
  return out.name ? (out as ParsedAnimation) : undefined
}

const keyframesName = (rule: SourceRule) =>
  /^@(?:-webkit-)?keyframes\s+(\S+)/i.exec(rule.atRules.at(-1) ?? '')?.[1]

const shape = (a: ParsedAnimation) =>
  JSON.stringify([a.name, a.easing, a.iterations, a.direction, a.fillMode])

export function brandAnimations(input: {
  rules: SourceRule[]
  uses: Use[]
  valueOf: (declaration: SourceDeclaration) => string
}): {
  animations: Record<string, BrandAnimation>
  outcomes: Map<number, Outcome>
} {
  const keyframes = new Map<string, Record<string, Record<string, string>>>()
  for (const rule of input.rules) {
    if (rule.kind !== 'keyframes') continue
    const name = keyframesName(rule)
    if (!name) continue
    const frames = keyframes.get(name) ?? {}
    const frame = (frames[rule.selector] ??= {})
    for (const declaration of rule.declarations)
      frame[camel(declaration.property)] = input.valueOf(declaration)
    keyframes.set(name, frames)
  }

  // Selectors the page stops animating under reduced motion.
  const stopped = new Set<string>()
  for (const rule of input.rules)
    if (
      rule.kind === 'style' &&
      rule.atRules.some((at) => REDUCED.test(at)) &&
      rule.declarations.some(
        (d) =>
          (d.property === 'animation' || d.property === 'animation-name') &&
          d.value === 'none',
      )
    )
      for (const selector of rule.selector.split(','))
        stopped.add(selector.trim())
  const selectorOf = new Map(input.rules.map((r) => [r.id, r.selector]))

  const animations: Record<string, BrandAnimation> = {}
  const named = new Map<string, string>()
  const outcomes = new Map<number, Outcome>()
  for (const use of input.uses) {
    if (use.property !== 'animation' || use.runtime?.length) continue
    if (use.value === 'none') {
      outcomes.set(use.id, { kind: 'token', prop: 'animation', token: 'none' })
      continue
    }
    const parsed = parseAnimation(use.value)
    if (!parsed) continue
    const frames = keyframes.get(parsed.name)
    if (!frames) {
      outcomes.set(use.id, {
        kind: 'raw',
        reason: `no @keyframes ${parsed.name} on the page`,
      })
      continue
    }
    const key = shape(parsed)
    let name = named.get(key)
    if (!name) {
      name = parsed.name
      for (let n = 2; animations[name]; n += 1) name = `${parsed.name}-${n}`
      named.set(key, name)
      animations[name] = {
        keyframes: frames,
        ...(parsed.duration !== undefined && { duration: parsed.duration }),
        ...(parsed.easing !== undefined && { easing: parsed.easing }),
        ...(parsed.iterations !== undefined && {
          iterations: parsed.iterations,
        }),
        ...(parsed.direction !== undefined && { direction: parsed.direction }),
        ...(parsed.fillMode !== undefined && { fillMode: parsed.fillMode }),
        reducedMotion: 'keep',
      }
    }
    const animation = animations[name]!
    const selectors = (selectorOf.get(use.rule) ?? '')
      .split(',')
      .map((s) => s.trim())
    if (stopped.has('*') || selectors.some((s) => stopped.has(s)))
      animation.reducedMotion = 'none'
    const props = ['animation']
    const tokens = [name]
    if (parsed.duration !== animation.duration) {
      props.push('duration')
      tokens.push(String(parsed.duration ?? 0))
    }
    if (parsed.delay) {
      props.push('delay')
      tokens.push(String(parsed.delay))
    }
    outcomes.set(use.id, {
      kind: 'token',
      prop: props.join(' + '),
      token: tokens.join(' '),
    })
  }
  return { animations, outcomes }
}
