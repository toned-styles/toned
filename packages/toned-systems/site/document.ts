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

/** The document fields one page can declare apart from the others. */
export interface SiteDocumentLayer {
  /** `* { box-sizing }`; pseudo-elements keep the initial box. */
  boxSizing?: 'border-box' | 'content-box'
  /** Under `prefers-reduced-motion: reduce`, what every element stops. */
  reducedMotion?: readonly ReducedMotionStop[]
  /** The stop also reaches every `::before` and `::after`. */
  reducedMotionPseudoElements?: boolean
  /** The ring a `:focus-visible` element draws. */
  focusRing?: {
    width: string
    color: string
    style?: 'solid' | 'dashed' | 'dotted' | 'double'
    offset?: string
    radius?: string
  }
}

export interface SiteDocument extends SiteDocumentLayer {
  /**
   * Fields one page declares apart from the others, by page name. Each
   * renders under `:root[data-page="<name>"]`, inside `:where()` so the
   * rule keeps the specificity of the site-wide one. A field the site
   * declares is not declared again for a page.
   */
  pages?: Readonly<Record<string, SiteDocumentLayer>>
}

const STOPS: Record<ReducedMotionStop, string> = {
  transitions: 'transition: none !important;',
  animations: 'animation: none !important;',
  'smooth-scroll': 'scroll-behavior: auto !important;',
}

const FIELDS = [
  'boxSizing',
  'focusRing',
  'reducedMotion',
  'reducedMotionPseudoElements',
] as const

/** The document layer as CSS, one rule per line; empty when nothing is declared. */
export function siteDocumentCss(document: SiteDocument = {}): string {
  const { pages = {}, ...site } = document
  for (const [page, layer] of Object.entries(pages))
    for (const field of FIELDS)
      if (site[field] !== undefined && layer[field] !== undefined)
        throw new Error(
          `document ${field} is declared for the site and for page ${page}; declare it in one place`,
        )
  return [
    ...layerLines(site, (selectors) => selectors.join(', ')),
    ...Object.entries(pages).flatMap(([page, layer]) => {
      const scope = `:where(:root[data-page=${JSON.stringify(page)}])`
      // `*` reaches the root too: the scope itself, and each descendant.
      return layerLines(layer, (selectors) =>
        selectors
          .flatMap((selector) => [
            `${scope}${selector.replace(/^\*/, '')}`,
            `${scope} ${selector}`,
          ])
          .join(', '),
      )
    }),
  ].join('\n')
}

function layerLines(
  layer: SiteDocumentLayer,
  select: (selectors: readonly string[]) => string,
): string[] {
  const lines: string[] = []
  if (layer.boxSizing)
    lines.push(`${select(['*'])} { box-sizing: ${layer.boxSizing}; }`)
  const ring = layer.focusRing
  if (ring)
    lines.push(
      `${select([':focus-visible'])} { ${[
        `outline: ${ring.width} ${ring.style ?? 'solid'} var(--focus-ring, ${ring.color});`,
        ...(ring.offset ? [`outline-offset: ${ring.offset};`] : []),
        ...(ring.radius ? [`border-radius: ${ring.radius};`] : []),
      ].join(' ')} }`,
    )
  const stops = layer.reducedMotion ?? []
  if (stops.length)
    lines.push(
      `@media (prefers-reduced-motion: reduce) { ${select(
        layer.reducedMotionPseudoElements
          ? ['*', '*::before', '*::after']
          : ['*'],
      )} { ${(['transitions', 'animations', 'smooth-scroll'] as const)
        .filter((stop) => stops.includes(stop))
        .map((stop) => STOPS[stop])
        .join(' ')} } }`,
    )
  return lines
}
