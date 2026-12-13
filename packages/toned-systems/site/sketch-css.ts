/**
 * A sketch's styles as a real stylesheet.
 *
 * Sketch styles are raw CSS properties nested under the keys a site system
 * reads: a state alias (`':in'`), a pseudo-element (`'::after'`), a media key
 * (`'@md'`, `'@!can-hover'`, `'@media (…)'`, or a brand key naming a
 * `supports (…)` feature query) and a context (`'@within hero:in'`,
 * with `$context: 'hero'` on the part that provides it). `sketchCss` resolves
 * each key the way the site system will, so a sketch looks in the browser as
 * its toned port will.
 *
 * @module site/sketch-css
 */
import { SITE_MEDIA, SITE_STATES } from './index.ts'

/** CSS declarations, with nested conditions under `:`, `::` and `@` keys. */
export interface SketchRules {
  [property: string]: string | number | readonly string[] | SketchRules
}

/** A context: a document root selector, or the states its provider can be in. */
export interface SketchContext {
  root?: string
  states?: readonly string[]
}

/** The names a sketch's keys read, beside the site's own. */
export interface SketchConditions {
  media?: Readonly<Record<string, string>>
  states?: Readonly<Record<string, string>>
  contexts?: Readonly<Record<string, SketchContext>>
}

export type SketchParts<K extends string> = {
  readonly [P in K]: { className: string }
} & {
  /** The stylesheet that gives every part its look. */
  readonly $css: string
}

export const isCondition = (key: string) =>
  key.startsWith(':') || key.startsWith('@')

const safe = (name: string) => name.replace(/[^\w-]/g, '-')

const kebab = (property: string) =>
  property.startsWith('--')
    ? property
    : property
        .replace(/^(Webkit|Moz|ms)(?=[A-Z])/, (m) => `-${m.toLowerCase()}`)
        .replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)

/** The class a context's provider carries. */
export const contextClass = (context: string) => `sk-ctx-${safe(context)}`

/** One compound selector: a list becomes `:is(…)`. */
const compound = (selector: string) =>
  selector.includes(',') ? `:is(${selector})` : selector

function stateSelector(name: string, conditions: SketchConditions): string {
  const known =
    conditions.states?.[name] ?? (SITE_STATES as Record<string, string>)[name]
  return known === undefined ? `:${name}` : compound(known)
}

/** The at-rule a media key opens: `@media …`, or `@supports …` for a feature query. */
function conditionRule(key: string, conditions: SketchConditions): string {
  if (key.startsWith('@media')) return key
  const negated = key.startsWith('@!')
  const name = key.slice(negated ? 2 : 1)
  const query =
    conditions.media?.[name] ??
    (SITE_MEDIA as Record<string, string>)[name] ??
    name
  const feature = /^supports\s+(.*)$/.exec(query)?.[1]
  if (feature)
    return negated ? `@supports not ${feature}` : `@supports ${feature}`
  return negated ? `@media not all and ${query}` : `@media ${query}`
}

function withinSelector(key: string, conditions: SketchConditions): string {
  const [name = '', state] = key.replace(/^@within\s+/, '').split(':')
  const root = conditions.contexts?.[name]?.root
  const provider =
    root === undefined ? `.${contextClass(name)}` : `:is(${root})`
  return state === undefined
    ? provider
    : `${provider}${stateSelector(state, conditions)}`
}

function rulesCss(
  selector: string,
  rules: SketchRules,
  conditions: SketchConditions,
): string[] {
  const declarations: string[] = []
  const nested: string[] = []
  for (const [key, value] of Object.entries(rules)) {
    if (key === '$context') continue
    if (typeof value !== 'object' || Array.isArray(value)) {
      declarations.push(`${kebab(key)}: ${String(value)};`)
      continue
    }
    const inner = value as SketchRules
    if (key.startsWith('::'))
      nested.push(...rulesCss(`${selector}${key}`, inner, conditions))
    else if (key.startsWith(':'))
      nested.push(
        ...rulesCss(
          `${selector}${stateSelector(key.slice(1), conditions)}`,
          inner,
          conditions,
        ),
      )
    else if (key.startsWith('@within'))
      nested.push(
        ...rulesCss(
          `${withinSelector(key, conditions)} ${selector}`,
          inner,
          conditions,
        ),
      )
    else {
      const rule = conditionRule(key, conditions)
      for (const block of rulesCss(selector, inner, conditions))
        nested.push(`${rule} { ${block} }`)
    }
  }
  const own =
    declarations.length > 0 ? [`${selector} { ${declarations.join(' ')} }`] : []
  return [...own, ...nested]
}

/** Class names to spread on each part, and the CSS that styles them. */
export function sketchCss<const K extends string>(
  name: string,
  styles: Record<K, SketchRules>,
  conditions: SketchConditions = {},
): SketchParts<K> {
  const parts = {} as Record<K, { className: string }>
  const css: string[] = []
  for (const part of Object.keys(styles) as K[]) {
    const cls = `sk-${safe(name)}-${safe(part)}`
    const provides = styles[part]['$context']
    const contexts =
      provides === undefined
        ? []
        : (Array.isArray(provides) ? provides : [String(provides)]).map(
            contextClass,
          )
    parts[part] = { className: [cls, ...contexts].join(' ') }
    css.push(...rulesCss(`.${cls}`, styles[part], conditions))
  }
  return { ...parts, $css: css.join('\n') }
}
