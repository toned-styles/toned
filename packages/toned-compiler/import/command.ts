/**
 * `toned import <page.html>... --system <module|none> --out <dir>`.
 *
 * One page writes its files at `--out`. Several pages are one site: one
 * `brand.ts` and `vocabulary.ts` at `--out`, and each page's files in a
 * folder named by its path under the pages' common folder (`home` for the
 * top `index.html`, `order` for `order/index.html`).
 *
 * Flags: `--replace` overwrites an existing `--out`; `--root <dir>` resolves
 * absolute asset paths (`/css/site.css`); `--sketch-module <path>` is where
 * sketches import `defineSketch` from (default `../define.ts`); `--exact`
 * keeps every value its own token; `--class-prefix <prefix>` names each kept
 * class with the prefix, in the markup, the CSS and the scripts that read it.
 * `--route <path>=<route>`, repeatable, sends links to an imported page's
 * path to the route that serves it in the port.
 *
 * @module import/command
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  importPage,
  type ImportResult,
  type Report,
  type Vocabulary,
} from './index.ts'
import { importSite, type SiteResult } from './site.ts'

export interface ImportArgs {
  /** One page, or several pages of one site. */
  pages: string[]
  system: string
  out: string
  replace: boolean
  root?: string
  sketchModule?: string
  /** Zero tolerance: every value keeps its own token, for a faithful port. */
  exact?: boolean
  /** A prefix for the classes the port keeps, such as `hq-`. */
  classPrefix?: string
  /** Each imported page's path to the route that serves it in the port. */
  routes?: Record<string, string>
}

export const IMPORT_USAGE =
  'toned import <page.html>... --system <module|none> --out <dir> [--replace] [--root <dir>] [--sketch-module <path>] [--exact] [--class-prefix <prefix>] [--route <path>=<route>]...'

export function parseImportArgs(args: string[]): ImportArgs {
  const flags: Record<string, string | true> = {}
  const routes: Record<string, string> = {}
  const positional: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const [name, inline] = arg.slice(2).split(/=(.*)/s)
    if (name === 'replace' || name === 'exact') flags[name] = true
    else if (name === 'route') {
      const value = inline ?? args[++i] ?? ''
      const [path, route] = value.split(/=(.*)/s)
      if (!path || !route)
        throw new Error(`--route needs <path>=<route>; ${IMPORT_USAGE}`)
      routes[path] = route
    } else if (
      ['system', 'out', 'root', 'sketch-module', 'class-prefix'].includes(name!)
    ) {
      const value = inline ?? args[++i]
      if (!value) throw new Error(`--${name} needs a value; ${IMPORT_USAGE}`)
      flags[name!] = value
    } else throw new Error(`unknown flag --${name}; ${IMPORT_USAGE}`)
  }
  if (!positional.length || typeof flags['out'] !== 'string')
    throw new Error(`expected ${IMPORT_USAGE}`)
  return {
    pages: positional,
    system: typeof flags['system'] === 'string' ? flags['system'] : 'none',
    out: flags['out'],
    replace: flags['replace'] === true,
    ...(flags['exact'] === true ? { exact: true } : {}),
    ...(typeof flags['root'] === 'string' ? { root: flags['root'] } : {}),
    ...(typeof flags['sketch-module'] === 'string'
      ? { sketchModule: flags['sketch-module'] }
      : {}),
    ...(typeof flags['class-prefix'] === 'string'
      ? { classPrefix: flags['class-prefix'] }
      : {}),
    ...(Object.keys(routes).length ? { routes } : {}),
  }
}

/** An import's declarations and sketches, summed over a site's pages. */
export function importSummary(result: ImportResult | SiteResult): {
  counts: Report['counts']
  sketches: number
} {
  const reports =
    'conflicts' in result.report
      ? Object.values((result as SiteResult).pages)
      : [result.report as Report]
  const counts: Report['counts'] = {
    declarations: 0,
    outcomes: 0,
    token: 0,
    raw: 0,
    structural: 0,
    carried: 0,
  }
  for (const report of reports)
    for (const key of Object.keys(counts) as (keyof typeof counts)[])
      counts[key] += report.counts[key]
  return {
    counts,
    sketches: reports.reduce((sum, report) => sum + report.sections.length, 0),
  }
}

/** Run an import and write its files. Refuses an existing `--out` without `--replace`. */
export async function runImport(
  args: ImportArgs,
): Promise<ImportResult | SiteResult> {
  const out = resolve(args.out)
  if (existsSync(out)) {
    if (!args.replace)
      throw new Error(`${out} exists; pass --replace to overwrite it`)
    rmSync(out, { recursive: true })
  }
  const pages = args.pages.map((page) => resolve(page))
  const root = resolve(args.root ?? dirname(pages[0]!))
  const reader = (page: string) => (href: string) => {
    if (/^([a-z]+:)?\/\//i.test(href) || href.startsWith('data:')) return
    const path = href.replace(/[?#].*$/, '')
    const file = path.startsWith('/')
      ? join(root, path)
      : resolve(dirname(page), path)
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined
  }
  let system: { name: string; vocabulary: Vocabulary } | undefined
  if (args.system !== 'none') {
    const module = (await import(pathToFileURL(resolve(args.system)).href)) as {
      vocabulary?: Vocabulary
    }
    if (!module.vocabulary)
      throw new Error(`${args.system} exports no vocabulary`)
    system = { name: args.system, vocabulary: module.vocabulary }
  }
  const shared = {
    ...(system ? { system } : {}),
    ...(args.sketchModule ? { sketchModule: args.sketchModule } : {}),
    ...(args.exact ? { exact: true } : {}),
    ...(args.classPrefix ? { classPrefix: args.classPrefix } : {}),
    ...(args.routes ? { routes: args.routes } : {}),
  }
  const result =
    pages.length === 1
      ? importPage({
          page: basename(pages[0]!),
          html: readFileSync(pages[0]!, 'utf8'),
          readAsset: reader(pages[0]!),
          ...shared,
        })
      : importSite({
          pages: pages.map((page) => ({
            path: relative(root, page).split(sep).join('/'),
            html: readFileSync(page, 'utf8'),
            readAsset: reader(page),
          })),
          ...shared,
        })
  for (const [name, text] of Object.entries(result.files)) {
    // A rewritten external script keeps its path: `public/orgs/orb.js`.
    mkdirSync(dirname(join(out, name)), { recursive: true })
    writeFileSync(join(out, name), text)
  }
  return result
}
