/**
 * `toned import a.html b.html`: several pages of one site, as one brand.
 *
 * Each page is read on its own, with declaration and rule ids that carry on
 * from the page before. One vocabulary is built over every page's values,
 * so a colour two pages share is one token. Each page's files go under its
 * own folder and import the one `brand.ts` and `vocabulary.ts` at the top.
 *
 * The brand's parts merge across pages. An entry two pages declare alike is
 * one entry. One they declare apart is a conflict: a name the import made
 * (a brand animation, a token a root variable names) is renamed for the
 * later page with the page's name as a suffix; a name the page wrote that
 * every page shares (a state, a media query, a context, a parameter, the
 * document layer) is refused. The report lists every rename; nothing is
 * last-wins.
 *
 * @module import/site
 */
import type { BrandAnimation } from './animations.ts'
import type { DocumentLayer } from './document.ts'
import { brandSource, vocabularySource } from './emit.ts'
import {
  analysePage,
  emitPage,
  pageVocabulary,
  planBrand,
  type FirstIds,
  type ImportOptions,
  type PageBrand,
  type Report,
} from './index.ts'
import { mergeSectionPlans } from './merge.ts'
import type { BrandParameters } from './parameters.ts'
import type { ContextPlan } from './selector.ts'

export interface SitePage {
  /** The page's path under the site root, such as `directions/b9/index.html`. */
  path: string
  html: string
  /** A linked stylesheet's or external script's text, relative to this page. */
  readAsset: (href: string) => string | undefined
}

export interface SiteOptions extends Omit<
  ImportOptions,
  'page' | 'html' | 'readAsset'
> {
  pages: readonly SitePage[]
}

export interface SiteConflict {
  kind: 'animation' | 'root variable'
  name: string
  /** The page that kept the name, then the page that was renamed. */
  pages: [string, string]
  resolution: string
}

export interface SiteReport {
  pages: { name: string; path: string; counts: Report['counts'] }[]
  conflicts: SiteConflict[]
  /** Sections whose files are identical on several pages: candidates to share. */
  shared: { section: string; pages: string[] }[]
}

export interface SiteResult {
  /** File name to contents; each page's under its folder. */
  files: Record<string, string>
  report: SiteReport
  /** Each page's own report, by page name. */
  pages: Record<string, Report>
}

/** The site's document layer: shared fields, and each page's own. */
export interface SiteDocumentPlan extends DocumentLayer {
  pages?: Record<string, DocumentLayer>
}

/** One page's part of the brand, as `mergeBrands` reads it. */
export interface BrandPart {
  name: string
  states: Record<string, string>
  media: Record<string, string>
  contexts: Record<string, ContextPlan>
  animations: Record<string, BrandAnimation>
  parameters: BrandParameters['parameters']
  document: DocumentLayer
  runtime: readonly string[]
}

/**
 * Each page's folder: its path under the pages' common folder, without
 * `index.html` or `.html`, slashes as dashes. The common folder's own index
 * is `home`.
 */
export function pageNames(paths: readonly string[]): string[] {
  const folders = paths.map((path) => path.split('/').slice(0, -1))
  let common = folders[0]?.length ?? 0
  for (const folder of folders)
    for (let i = 0; i < common; i++)
      if (folder[i] !== folders[0]![i]) common = i
  const names = paths.map(
    (path) =>
      path
        .split('/')
        .slice(common)
        .join('/')
        .replace(/(^|\/)index\.html?$/, '')
        .replace(/\.html?$/, '')
        .replace(/[^\w-]+/g, '-') || 'home',
  )
  names.forEach((name, index) => {
    const first = names.indexOf(name)
    if (first !== index)
      throw new Error(
        `two pages are named ${name}: ${paths[first]} and ${paths[index]}`,
      )
  })
  return names
}

/** The pages' root variables as one set of seeds; a later page's differing one is renamed. */
export function mergeRootVars(
  pages: readonly { name: string; rootVars: ReadonlyMap<string, string> }[],
): { rootVars: Map<string, string>; conflicts: SiteConflict[] } {
  const rootVars = new Map<string, string>()
  const from = new Map<string, string>()
  const conflicts: SiteConflict[] = []
  for (const page of pages)
    for (const [name, value] of page.rootVars) {
      const known = rootVars.get(name)
      if (known === undefined) {
        rootVars.set(name, value)
        from.set(name, page.name)
        continue
      }
      if (known === value) continue
      const renamed = unique(`${name}-${page.name}`, (n) => rootVars.has(n))
      rootVars.set(renamed, value)
      conflicts.push({
        kind: 'root variable',
        name,
        pages: [from.get(name)!, page.name],
        resolution: `${page.name} names its value ${renamed.slice(2)}`,
      })
    }
  return { rootVars, conflicts }
}

/**
 * The site brand's parts. Returns the merged parts, each page's animation
 * renames and the conflicts renamed; throws every refusal at once.
 */
export function mergeBrands(parts: readonly BrandPart[]) {
  const refusals: string[] = []
  const labels = parts.map((part) => part.name)
  let plans: ReturnType<typeof mergeSectionPlans> = {
    states: {},
    media: {},
    contexts: {},
  }
  try {
    plans = mergeSectionPlans(parts, labels)
  } catch (error) {
    refusals.push((error as Error).message)
  }

  const animations: Record<string, BrandAnimation> = {}
  const animationFrom = new Map<string, string>()
  const renames = new Map<string, Map<string, string>>()
  const conflicts: SiteConflict[] = []
  for (const part of parts) {
    const local = new Map<string, string>()
    for (const [name, animation] of Object.entries(part.animations)) {
      const known = animations[name]
      if (!known) {
        animations[name] = animation
        animationFrom.set(name, part.name)
        continue
      }
      if (JSON.stringify(known) === JSON.stringify(animation)) continue
      const renamed = unique(
        `${name}-${part.name}`,
        (n) => n in animations || n in part.animations,
      )
      animations[renamed] = animation
      local.set(name, renamed)
      conflicts.push({
        kind: 'animation',
        name,
        pages: [animationFrom.get(name)!, part.name],
        resolution: `${part.name} uses ${renamed}`,
      })
    }
    renames.set(part.name, local)
  }

  type Parameter = BrandParameters['parameters'][string]
  const parameters: BrandParameters['parameters'] = {}
  const parameterFrom = new Map<string, string>()
  const copy = (type: Parameter): Parameter =>
    type === 'number'
      ? type
      : Array.isArray(type)
        ? [...type]
        : { ...type, ...(type.values ? { values: [...type.values] } : {}) }
  // A registration's values, or the plain shape it stands for.
  const valuesOf = (type: Parameter): 'number' | string[] =>
    type === 'number' || Array.isArray(type)
      ? type
      : ((type.values as string[] | undefined) ?? 'number')
  const shape = (type: Parameter) =>
    valuesOf(type) === 'number' ? 'a number' : 'a list'
  for (const part of parts)
    for (const [name, type] of Object.entries(part.parameters)) {
      const known = parameters[name]
      if (known === undefined) {
        parameters[name] = copy(type)
        parameterFrom.set(name, part.name)
        continue
      }
      const a = valuesOf(known)
      const b = valuesOf(type)
      if (a === 'number' || b === 'number') {
        if (a !== b)
          refusals.push(
            `parameter ${name} is ${shape(known)} on ${parameterFrom.get(name)} and ${shape(type)} on ${part.name}`,
          )
      } else for (const value of b) if (!a.includes(value)) a.push(value)
      if (typeof type === 'object' && !Array.isArray(type)) {
        if (typeof known === 'object' && !Array.isArray(known)) {
          if (
            known.syntax !== type.syntax ||
            known.initial !== type.initial ||
            known.inherits !== type.inherits
          )
            refusals.push(
              `parameter ${name} is registered apart on ${parameterFrom.get(name)} and ${part.name}`,
            )
        } else
          parameters[name] = {
            ...type,
            ...(a === 'number' ? {} : { values: a }),
          }
      }
    }

  // A field every page declares alike is the site's. One they declare apart
  // is each page's, scoped to its root by `data-page`.
  const document: SiteDocumentPlan = {}
  for (const field of [
    'boxSizing',
    'focusRing',
    'reducedMotion',
    'reducedMotionPseudoElements',
  ] as const) {
    const show = (part: BrandPart) => JSON.stringify(part.document[field])
    if (parts.every((part) => show(part) === show(parts[0]!))) {
      if (parts[0]?.document[field] !== undefined)
        Object.assign(document, { [field]: parts[0].document[field] })
      continue
    }
    for (const part of parts)
      if (part.document[field] !== undefined)
        Object.assign(((document.pages ??= {})[part.name] ??= {}), {
          [field]: part.document[field],
        })
  }

  if (refusals.length)
    throw new Error(
      `the pages' brands cannot merge:\n${refusals.map((r) => `- ${r}`).join('\n')}`,
    )
  return {
    ...plans,
    animations,
    parameters,
    document,
    runtime: [...new Set(parts.flatMap((part) => part.runtime))].sort(),
    renames,
    conflicts,
  }
}

/** Rename a page's brand animations, in its brand and in every outcome naming them. */
function renameAnimations(brand: PageBrand, renames: Map<string, string>) {
  if (!renames.size) return
  const motion = brand.motion
  motion.animations = Object.fromEntries(
    Object.entries(motion.animations).map(([name, animation]) => [
      renames.get(name) ?? name,
      animation,
    ]),
  )
  for (const [id, outcome] of motion.outcomes) {
    if (outcome.kind !== 'token') continue
    if (outcome.prop.split(' + ')[0] !== 'animation') continue
    motion.outcomes.set(id, {
      ...outcome,
      token: outcome.token
        .split(' ')
        .map((word) => renames.get(word) ?? word)
        .join(' '),
    })
  }
}

function unique(name: string, taken: (name: string) => boolean) {
  let out = name
  for (let n = 2; taken(out); n += 1) out = `${name}-${n}`
  return out
}

/** Sections whose component and styles are the same on several pages. */
function sharedSections(
  names: readonly string[],
  results: readonly { files: Record<string, string> }[],
): SiteReport['shared'] {
  const byContent = new Map<string, { section: string; pages: string[] }>()
  results.forEach((result, index) => {
    for (const file of Object.keys(result.files)) {
      const section = file.match(/^([\w-]+)\.sketch\.tsx$/)?.[1]
      if (!section) continue
      const key = [
        section,
        ...['tsx', 'styles.ts', 'sketch.tsx'].map(
          (ext) => result.files[`${section}.${ext}`] ?? '',
        ),
      ].join('\0')
      const entry = byContent.get(key) ?? { section, pages: [] }
      entry.pages.push(names[index]!)
      byContent.set(key, entry)
    }
  })
  return [...byContent.values()].filter((entry) => entry.pages.length > 1)
}

/** A relative sketch module, as a page one folder deeper reaches it. */
const deeper = (module: string) =>
  module.startsWith('.') ? `../${module}` : module

export function importSite(options: SiteOptions): SiteResult {
  const { pages, ...shared } = options
  if (!pages.length) throw new Error('a site needs at least one page')
  const names = pageNames(pages.map((page) => page.path))
  let ids: FirstIds = { firstId: 0, firstRuleId: 0 }
  const analyses = pages.map((page) => {
    const analysis = analysePage(
      {
        ...shared,
        page: page.path.split('/').pop()!,
        html: page.html,
        readAsset: page.readAsset,
        sketchModule: deeper(shared.sketchModule ?? '../define.ts'),
      },
      ids,
    )
    ids = analysis.next
    return analysis
  })
  const roots = mergeRootVars(
    analyses.map((analysis, index) => ({
      name: names[index]!,
      rootVars: analysis.rootVars,
    })),
  )
  const vocab = pageVocabulary(analyses, roots.rootVars, shared)
  const brands = analyses.map((analysis) => planBrand(analysis, vocab))
  const merged = mergeBrands(
    brands.map((brand, index) => ({
      name: names[index]!,
      ...brand.plans,
      animations: brand.motion.animations,
      parameters: brand.parameters.parameters,
      document: brand.document.document,
      runtime: brand.runtime,
    })),
  )
  brands.forEach((brand, index) =>
    renameAnimations(brand, merged.renames.get(names[index]!)!),
  )

  // A page with document fields of its own names itself on its root.
  analyses.forEach((analysis, index) => {
    const name = names[index]!
    if (!merged.document.pages?.[name]) return
    const attrs = analysis.page.root.attrs
    const known = attrs.find(([key]) => key === 'data-page')
    if (known && known[1] !== name)
      throw new Error(
        `page ${name} needs data-page="${name}" on its root for its document fields, and already has data-page="${known[1]}"`,
      )
    if (!known) attrs.push(['data-page', name])
  })

  const files: Record<string, string> = {}
  const publicFrom = new Map<string, string>()
  const refusals: string[] = []
  const results = analyses.map((analysis, index) => {
    const name = names[index]!
    const result = emitPage(analysis, brands[index]!, vocab, {
      brandModule: '../brand.ts',
    })
    for (const [file, text] of Object.entries(result.files)) {
      if (!file.startsWith('public/')) {
        files[`${name}/${file}`] = text
        continue
      }
      // A served file is the site's: one copy, the same for every page.
      if (file in files && files[file] !== text)
        refusals.push(
          `${file} is rewritten differently on ${publicFrom.get(file)} and ${name}`,
        )
      if (!publicFrom.has(file)) publicFrom.set(file, name)
      files[file] = text
    }
    return result
  })
  if (refusals.length)
    throw new Error(
      `the pages cannot share their files:\n${refusals.map((r) => `- ${r}`).join('\n')}`,
    )

  if (!shared.system) {
    files['vocabulary.ts'] = vocabularySource(vocab)
    files['brand.ts'] = brandSource(
      vocab,
      analyses[0]!.options.page
        .replace(/\.html?$/, '')
        .replace(/[^\w-]+/g, '-'),
      merged.contexts,
      merged.states,
      merged.media,
      merged.runtime.filter((name) => !(name in merged.parameters)),
      merged.animations,
      merged.parameters,
      { ...merged.document },
    )
  }
  const report: SiteReport = {
    pages: results.map((result, index) => ({
      name: names[index]!,
      path: pages[index]!.path,
      counts: result.report.counts,
    })),
    conflicts: [...roots.conflicts, ...merged.conflicts],
    shared: sharedSections(
      names,
      results.map((result) => ({ files: result.files })),
    ),
  }
  files['report.json'] = `${JSON.stringify(report, null, 2)}\n`
  files['report.md'] = siteMarkdown(report)
  return {
    files,
    report,
    pages: Object.fromEntries(
      results.map((result, index) => [names[index]!, result.report]),
    ),
  }
}

function siteMarkdown(report: SiteReport): string {
  const lines = [
    '# Import of a site',
    '',
    '## Pages',
    '',
    '| Page | Path | Declarations | Token | Raw | Structural |',
    '| --- | --- | --- | --- | --- | --- |',
    ...report.pages.map(
      ({ name, path, counts }) =>
        `| ${name} | ${path} | ${counts.declarations} | ${counts.token} | ${counts.raw} | ${counts.structural} |`,
    ),
    '',
    '## Conflicts',
    '',
    ...(report.conflicts.length
      ? report.conflicts.map(
          (c) =>
            `- ${c.kind} ${c.name}: ${c.pages[0]} and ${c.pages[1]} differ; ${c.resolution}.`,
        )
      : ['None: every brand entry two pages declare, they declare alike.']),
    '',
    '## Sections to share',
    '',
    ...(report.shared.length
      ? report.shared.map(
          (s) =>
            `- ${s.section}: identical on ${s.pages.join(', ')}. A candidate for one shared component; the import does not merge them.`,
        )
      : ['None.']),
    '',
  ]
  return lines.join('\n')
}
