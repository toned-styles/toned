/**
 * `toned import <page.html> --system <module|none> --out <dir>`.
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
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { importPage, type ImportResult, type Vocabulary } from './index.ts'

export interface ImportArgs {
  page: string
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
  'toned import <page.html> --system <module|none> --out <dir> [--replace] [--root <dir>] [--sketch-module <path>] [--exact] [--class-prefix <prefix>] [--route <path>=<route>]...'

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
  if (positional.length !== 1 || typeof flags.out !== 'string')
    throw new Error(`expected ${IMPORT_USAGE}`)
  return {
    page: positional[0]!,
    system: typeof flags.system === 'string' ? flags.system : 'none',
    out: flags.out,
    replace: flags.replace === true,
    ...(flags.exact === true ? { exact: true } : {}),
    ...(typeof flags.root === 'string' ? { root: flags.root } : {}),
    ...(typeof flags['sketch-module'] === 'string'
      ? { sketchModule: flags['sketch-module'] }
      : {}),
    ...(typeof flags['class-prefix'] === 'string'
      ? { classPrefix: flags['class-prefix'] }
      : {}),
    ...(Object.keys(routes).length ? { routes } : {}),
  }
}

/** Run an import and write its files. Refuses an existing `--out` without `--replace`. */
export async function runImport(args: ImportArgs): Promise<ImportResult> {
  const out = resolve(args.out)
  if (existsSync(out)) {
    if (!args.replace)
      throw new Error(`${out} exists; pass --replace to overwrite it`)
    rmSync(out, { recursive: true })
  }
  const page = resolve(args.page)
  const root = resolve(args.root ?? dirname(page))
  const readAsset = (href: string) => {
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
  const result = importPage({
    page: basename(page),
    html: readFileSync(page, 'utf8'),
    readAsset,
    ...(system ? { system } : {}),
    ...(args.sketchModule ? { sketchModule: args.sketchModule } : {}),
    ...(args.exact ? { exact: true } : {}),
    ...(args.classPrefix ? { classPrefix: args.classPrefix } : {}),
    ...(args.routes ? { routes: args.routes } : {}),
  })
  for (const [name, text] of Object.entries(result.files)) {
    // A rewritten external script keeps its path: `public/orgs/orb.js`.
    mkdirSync(dirname(join(out, name)), { recursive: true })
    writeFileSync(join(out, name), text)
  }
  return result
}
