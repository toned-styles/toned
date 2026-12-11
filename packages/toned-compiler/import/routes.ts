const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Routes links between imported pages: each quoted URL (an attribute or a script
 * literal) whose path is exactly a mapped page's path takes that page's route,
 * keeping its query and hash. A path a mapped page only prefixes, such as an
 * asset beside it, is left alone.
 */
export function routePages(
  text: string,
  routes: Readonly<Record<string, string>>,
): string {
  const paths = Object.keys(routes).sort((a, b) => b.length - a.length)
  if (!paths.length) return text
  const pattern = new RegExp(
    `(["'\`])(${paths.map(escape).join('|')})(?=[?#"'\`$])`,
    'g',
  )
  return text.replace(
    pattern,
    (_, quote: string, path: string) => quote + routes[path]!,
  )
}
