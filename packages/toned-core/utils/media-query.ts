/** The web media types a named media condition may lead with. */
export type MediaType = 'all' | 'print' | 'screen'

/**
 * A raw web media condition: a parenthesised query such as
 * `(prefers-reduced-motion: reduce)`, one led by a media type such as
 * `print` or `screen and (min-width: 48rem)`, or a feature query led by
 * `supports`, such as `supports (animation-timeline: scroll())`, which the
 * build toggles under `@supports`. Anything else in a media map is a length
 * threshold.
 */
export type MediaCondition =
  | `(${string})`
  | MediaType
  | `${MediaType} and ${string}`
  | `only ${MediaType}${string}`
  | `supports ${string}`

const MEDIA_TYPE = /^(?:only\s+)?(?:all|print|screen)(?:$|\s)/
const SUPPORTS = 'supports '

/** Whether a media-map value is a raw condition (the query itself) rather than a length. */
export const isMediaCondition = (value: unknown): value is MediaCondition =>
  typeof value === 'string' &&
  ((value.startsWith('(') && value.endsWith(')')) ||
    MEDIA_TYPE.test(value) ||
    value.startsWith(SUPPORTS))

/** A feature query's condition, without its `supports` lead, or undefined for a media query. */
export const supportsQuery = (condition: string): string | undefined =>
  condition.startsWith(SUPPORTS)
    ? condition.slice(SUPPORTS.length).trim()
    : undefined

/** The at-rule prelude that holds a raw condition: `@supports …` or `@media …`. */
export const conditionRule = (condition: string): string => {
  const supports = supportsQuery(condition)
  return supports === undefined
    ? `@media ${condition}`
    : `@supports ${supports}`
}
