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
  timeline?: string
}

export interface BrandAnimation {
  keyframes: Record<string, Record<string, string>>
  duration?: number
  easing?: string
  iterations?: number | 'infinite'
  direction?: ParsedAnimation['direction']
  fillMode?: ParsedAnimation['fillMode']
  timeline?: string
  reducedMotion: 'none' | 'keep'
}

const EASING =
  /^(linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|(cubic-bezier|steps|linear)\(.*\))$/
const DIRECTION = /^(normal|reverse|alternate|alternate-reverse)$/
const FILL = /^(none|forwards|backwards|both)$/
const REDUCED = /prefers-reduced-motion:\s*reduce/
const MOTION_ONLY = /prefers-reduced-motion:\s*no-preference/

/**
 * The longhands an animation carries in its definition, by the field they
 * set. A longhand that applies to the elements an animation plays on, under
 * the same conditions or fewer, joins that animation: a later one overrides
 * the shorthand, any one shapes an `animation-name`.
 */
const LONGHANDS = {
  animationTimingFunction: 'easing',
  animationFillMode: 'fillMode',
  animationTimeline: 'timeline',
  animationIterationCount: 'iterations',
  animationDirection: 'direction',
} as const satisfies Record<string, keyof ParsedAnimation>
type Longhand = keyof typeof LONGHANDS

/**
 * The properties read only with the animation they shape: the longhands
 * and a bare `animation-name`. None is a brand property of its own, since
 * a bare name misses the keyframes toned renames and a bare timeline
 * escapes the scroll-timeline gate.
 */
export const ANIMATION_LONGHANDS: ReadonlySet<string> = new Set([
  'animationName',
  ...Object.keys(LONGHANDS),
])

/** A longhand's value as the field it sets, or undefined if it cannot be one. */
function longhandValue(
  field: (typeof LONGHANDS)[Longhand],
  value: string,
): ParsedAnimation[typeof field] | undefined {
  if (/,(?![^(]*\))/.test(value)) return undefined
  switch (field) {
    case 'easing':
      return EASING.test(value) ? value : undefined
    case 'fillMode':
      return FILL.test(value) && value !== 'none'
        ? (value as ParsedAnimation['fillMode'])
        : undefined
    case 'direction':
      return DIRECTION.test(value)
        ? (value as ParsedAnimation['direction'])
        : undefined
    case 'iterations':
      return value === 'infinite'
        ? 'infinite'
        : /^[\d.]+$/.test(value)
          ? Number(value)
          : undefined
    case 'timeline':
      return /^(scroll|view)\(.*\)$|^--[\w-]+$/.test(value) ? value : undefined
  }
}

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
  JSON.stringify([
    a.name,
    a.easing,
    a.iterations,
    a.direction,
    a.fillMode,
    a.timeline,
  ])

export function brandAnimations(input: {
  rules: SourceRule[]
  uses: Use[]
  valueOf: (declaration: SourceDeclaration) => string
  /** The elements a rule applies to, to join longhands to animations. */
  elementsOf?: (rule: number) => ReadonlySet<unknown>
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

  const atRulesOf = new Map(input.rules.map((r) => [r.id, r.atRules]))
  const longhands = input.uses.filter(
    (use) => use.property in LONGHANDS && !use.runtime?.length,
  )
  const absorbed = new Map<number, Set<string>>()
  const overlaps = (a: number, b: number) => {
    if (!input.elementsOf) return a === b
    const theirs = input.elementsOf(b)
    for (const element of input.elementsOf(a))
      if (theirs.has(element)) return true
    return false
  }
  /** Whether `other` applies wherever `use` does, conditions included. */
  const reaches = (use: Use, other: Use) => {
    const at = atRulesOf.get(use.rule) ?? []
    return (
      (atRulesOf.get(other.rule) ?? []).every((a) => at.includes(a)) &&
      overlaps(use.rule, other.rule)
    )
  }
  /**
   * The latest earlier shorthand on the same elements: a bare
   * `animation-name` keeps the timing it set.
   */
  const baseOf = (use: Use) =>
    input.uses.findLast(
      (other) =>
        other.property === 'animation' &&
        other.id < use.id &&
        !other.runtime?.length &&
        other.value !== 'none' &&
        reaches(use, other),
    )
  /** The longhands that shape one use, by field, the latest winning. */
  const joined = (use: Use, after: number | undefined) => {
    const found = new Map<string, Use>()
    for (const longhand of longhands) {
      // A shorthand resets the longhands written before it.
      if (after !== undefined && longhand.id < after) continue
      if (!reaches(use, longhand)) continue
      const field = LONGHANDS[longhand.property as Longhand]
      const current = found.get(field)
      if (!current || current.id < longhand.id) found.set(field, longhand)
    }
    return found
  }

  const animations: Record<string, BrandAnimation> = {}
  const named = new Map<string, string>()
  /** The brand animations each page keyframes name becomes. */
  const becomes = new Map<string, Set<string>>()
  const outcomes = new Map<number, Outcome>()
  for (const use of input.uses) {
    const shorthand = use.property === 'animation'
    if ((!shorthand && use.property !== 'animationName') || use.runtime?.length)
      continue
    if (use.value === 'none') {
      outcomes.set(use.id, { kind: 'token', prop: 'animation', token: 'none' })
      continue
    }
    const base = shorthand
      ? parseAnimation(use.value)
      : /^[a-zA-Z_][\w-]*$/.test(use.value)
        ? { name: use.value }
        : undefined
    if (!base) continue
    const inherited = shorthand ? undefined : baseOf(use)
    const timing = inherited && parseAnimation(inherited.value)
    const parsed: ParsedAnimation = {
      ...(timing && { ...timing, name: base.name }),
      ...base,
    }
    const shaping = joined(use, shorthand ? use.id : inherited?.id)
    for (const [field, longhand] of shaping) {
      const value = longhandValue(
        field as (typeof LONGHANDS)[Longhand],
        longhand.value,
      )
      if (value !== undefined)
        (parsed as unknown as Record<string, unknown>)[field] = value
    }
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
      const from = becomes.get(parsed.name) ?? new Set()
      becomes.set(parsed.name, from.add(name))
      animations[name] = {
        keyframes: frames,
        ...(parsed.duration !== undefined && { duration: parsed.duration }),
        ...(parsed.easing !== undefined && { easing: parsed.easing }),
        ...(parsed.iterations !== undefined && {
          iterations: parsed.iterations,
        }),
        ...(parsed.direction !== undefined && { direction: parsed.direction }),
        ...(parsed.fillMode !== undefined && { fillMode: parsed.fillMode }),
        ...(parsed.timeline !== undefined && { timeline: parsed.timeline }),
        reducedMotion: 'keep',
      }
    }
    const animation = animations[name]!
    const selectors = (selectorOf.get(use.rule) ?? '')
      .split(',')
      .map((s) => s.trim())
    if (
      stopped.has('*') ||
      selectors.some((s) => stopped.has(s)) ||
      (atRulesOf.get(use.rule) ?? []).some((a) => MOTION_ONLY.test(a))
    )
      animation.reducedMotion = 'none'
    for (const longhand of shaping.values()) {
      const names = absorbed.get(longhand.id) ?? new Set()
      absorbed.set(longhand.id, names.add(name))
    }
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
  for (const longhand of longhands)
    outcomes.set(
      longhand.id,
      absorbed.has(longhand.id)
        ? {
            kind: 'carried',
            reason: `carried by the brand animation${absorbed.get(longhand.id)!.size > 1 ? 's' : ''} ${[...absorbed.get(longhand.id)!].join(', ')}`,
          }
        : {
            kind: 'raw',
            reason: `${longhand.property} shapes no brand animation on the elements it applies to`,
          },
    )
  for (const rule of input.rules) {
    const names = rule.kind === 'keyframes' && becomes.get(keyframesName(rule)!)
    if (!names) continue
    for (const declaration of rule.declarations)
      outcomes.set(declaration.id, {
        kind: 'token',
        prop: 'animation',
        token: [...names].join(' '),
      })
  }
  return { animations, outcomes }
}
