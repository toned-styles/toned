/**
 * The site's document layer: the few rules every element follows, which no
 * part owns.
 *
 * A page's reset (`* { box-sizing }`), its reduced-motion stop and its focus
 * ring are brand decisions, not component styles. They are declared on the
 * brand as data, so each is a closed choice, and rendered once into the
 * page's global sheet with `siteDocumentCss`.
 *
 * The focus ring reads `--focus-ring` before its own colour, so a part that
 * sits on a dark ground sets `'--focus-ring'` (a brand parameter) and every
 * ring inside it follows.
 *
 * @module site/document
 */

/** What reduced motion stops on every element, with `!important`. */
export type ReducedMotionStop = 'transitions' | 'animations' | 'smooth-scroll'

export interface SiteDocument {
  /** `* { box-sizing }`; pseudo-elements keep the initial box. */
  boxSizing?: 'border-box' | 'content-box'
  /** Under `prefers-reduced-motion: reduce`, what every element stops. */
  reducedMotion?: readonly ReducedMotionStop[]
  /** The ring a `:focus-visible` element draws. */
  focusRing?: {
    width: string
    color: string
    style?: 'solid' | 'dashed' | 'dotted' | 'double'
    offset?: string
    radius?: string
  }
}

const STOPS: Record<ReducedMotionStop, string> = {
  transitions: 'transition: none !important;',
  animations: 'animation: none !important;',
  'smooth-scroll': 'scroll-behavior: auto !important;',
}

/** The document layer as CSS, one rule per line; empty when nothing is declared. */
export function siteDocumentCss(document: SiteDocument = {}): string {
  const lines: string[] = []
  if (document.boxSizing) lines.push(`* { box-sizing: ${document.boxSizing}; }`)
  const ring = document.focusRing
  if (ring)
    lines.push(
      `:focus-visible { ${[
        `outline: ${ring.width} ${ring.style ?? 'solid'} var(--focus-ring, ${ring.color});`,
        ...(ring.offset ? [`outline-offset: ${ring.offset};`] : []),
        ...(ring.radius ? [`border-radius: ${ring.radius};`] : []),
      ].join(' ')} }`,
    )
  const stops = document.reducedMotion ?? []
  if (stops.length)
    lines.push(
      `@media (prefers-reduced-motion: reduce) { * { ${(
        ['transitions', 'animations', 'smooth-scroll'] as const
      )
        .filter((stop) => stops.includes(stop))
        .map((stop) => STOPS[stop])
        .join(' ')} } }`,
    )
  return lines.join('\n')
}
