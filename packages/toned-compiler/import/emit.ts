/**
 * The importer's files, as source text: one sketch per section, the
 * structural stylesheet, the effects module, the brand and the vocabulary.
 *
 * @module import/emit
 */
import { DEFAULT_ALPHA_STEPS } from '@toned/core'
import { transformsApart } from '@toned/core/utils'

import type { SourceDeclaration, SourceRule } from './css.ts'
import type { DocumentLayer } from './document.ts'
import {
  attr,
  classes,
  type HtmlElement,
  type HtmlNode,
  type Page,
} from './html.ts'
import { parseSelectorList, stateName, type Dynamic } from './selector.ts'
import {
  structuralSelector,
  type Rules,
  type SketchSection,
} from './structure.ts'
import type { TokenRules } from './tokens.ts'
import type { Vocabulary } from './vocabulary.ts'

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

const quote = (text: string) =>
  `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`

const key = (name: string) => (IDENTIFIER.test(name) ? name : quote(name))

/** A plain value as TypeScript source, two-space indented. */
export function literal(value: unknown, indent = ''): string {
  if (typeof value === 'string') return quote(value)
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value)
  if (Array.isArray(value)) {
    // A list of records reads one record to a line.
    if (!value.some((item) => item && typeof item === 'object'))
      return `[${value.map((item) => literal(item, indent)).join(', ')}]`
    if (!value.length) return '[]'
    const inner = `${indent}  `
    return `[\n${value
      .map((item) => `${inner}${literal(item, inner)},`)
      .join('\n')}\n${indent}]`
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
    if (!entries.length) return '{}'
    const inner = `${indent}  `
    return `{\n${entries
      .map(([name, item]) => `${inner}${key(name)}: ${literal(item, inner)},`)
      .join('\n')}\n${indent}}`
  }
  return 'undefined'
}

/** HTML attributes whose React name differs. */
const REACT_NAMES: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
  maxlength: 'maxLength',
  minlength: 'minLength',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  crossorigin: 'crossOrigin',
  srcset: 'srcSet',
  imagesrcset: 'imageSrcSet',
  imagesizes: 'imageSizes',
  charset: 'charSet',
  autocomplete: 'autoComplete',
  autoplay: 'autoPlay',
  autofocus: 'autoFocus',
  playsinline: 'playsInline',
  allowfullscreen: 'allowFullScreen',
  frameborder: 'frameBorder',
  enctype: 'encType',
  novalidate: 'noValidate',
  datetime: 'dateTime',
  contenteditable: 'contentEditable',
  spellcheck: 'spellCheck',
  inputmode: 'inputMode',
  enterkeyhint: 'enterKeyHint',
  fetchpriority: 'fetchPriority',
  referrerpolicy: 'referrerPolicy',
  accesskey: 'accessKey',
  'accept-charset': 'acceptCharset',
  'http-equiv': 'httpEquiv',
  'xlink:href': 'xlinkHref',
  'xml:space': 'xmlSpace',
  'xml:lang': 'xmlLang',
  'xmlns:xlink': 'xmlnsXlink',
  checked: 'defaultChecked',
}

const BOOLEAN = new Set([
  'hidden',
  'open',
  'disabled',
  'checked',
  'required',
  'autofocus',
  'muted',
  'loop',
  'controls',
  'selected',
  'multiple',
  'novalidate',
  'readonly',
  'allowfullscreen',
  'inert',
  'playsinline',
  'autoplay',
  'defer',
  'async',
  'itemscope',
  'reversed',
])

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])

/** Phrasing elements whose edges sit inside a line, where a space renders. */
const INLINE = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'cite',
  'code',
  'data',
  'del',
  'dfn',
  'em',
  'i',
  'ins',
  'kbd',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
])

/** Containers where whitespace between children never renders. */
const BLOCKS = new Set([
  'section',
  'div',
  'ul',
  'ol',
  'nav',
  'header',
  'footer',
  'main',
  'article',
  'aside',
  'figure',
  'form',
  'table',
  'thead',
  'tbody',
  'tr',
  'dl',
  'select',
  'picture',
  'svg',
  'g',
  'defs',
  'symbol',
  'video',
  'audio',
  'fieldset',
  'details',
])

const reactName = (name: string, tag: string) => {
  if (name === 'value' && ['input', 'textarea', 'select'].includes(tag))
    return 'defaultValue'
  if (REACT_NAMES[name]) return REACT_NAMES[name]
  if (/^(data|aria)-/.test(name) || !name.includes('-')) return name
  return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
}

const attributeValue = (value: string) =>
  /["\\{}&\n]/.test(value) ? `{${JSON.stringify(value)}}` : `"${value}"`

export interface MarkupOptions {
  /** Class names that structural CSS or a script still reads. */
  keptClasses: ReadonlySet<string>
  /** A kept class's name in the port: the import's class prefix applied. */
  className?: (name: string) => string
  stateClasses: ReadonlySet<string>
  /** Class names only a script selects: the element carries them as `data-hook`. */
  hookClasses?: ReadonlySet<string>
  /**
   * The element family a component renders parts with (`<S.Title as="h1">`),
   * which composes a kept class into the part's own. Unset, parts spread the
   * sketch's `s` bag.
   */
  family?: string
  /** Collects what the markup drops: inline handlers, external scripts. */
  dropped: { line: number; reason: string }[]
}

/** A section's markup as JSX, with each part's spread. */
export function sectionJsx(
  section: SketchSection,
  options: MarkupOptions,
  /** The element to render, the section's root unless a component's own. */
  root: HtmlElement = section.root,
  /** Elements rendered by their own component: the name to render instead. */
  extracted: ReadonlyMap<HtmlElement, string> = new Map(),
): string {
  const element = (
    node: HtmlElement,
    indent: string,
    /** Inside the provider that passes its variant values. */
    provided = false,
  ): string => {
    const component = node === root ? undefined : extracted.get(node)
    if (component) return `${indent}<${component} />`
    // An element that takes its parameters from a variant has a provider of
    // its own, passing its values.
    const values = section.variantOf.get(node)
    if (values && options.family && !provided) {
      const axes = Object.entries(values)
        .map(([axis, value]) => `${axis}=${attributeValue(value)}`)
        .join(' ')
      const inner = element(node, `${indent}  `, true)
      return `${indent}<${options.family} ${axes}>\n${inner}\n${indent}</${options.family}>`
    }
    if (node.tag === 'script') {
      if (attr(node, 'src'))
        options.dropped.push({
          line: node.line,
          reason: `external script ${attr(node, 'src')} is not loaded by the sketch`,
        })
      return ''
    }
    if (node.tag === 'style' || node.tag === 'link') return ''
    const part = section.partOf.get(node)
    // The document's <html> and <body> preview as divs: a sketch renders
    // inside the studio's page, and the site spreads the parts onto its own.
    const tag = section.only ? 'div' : node.tag
    const family = part ? options.family : undefined
    const props: string[] = []
    const kept = classes(node)
      .filter((name) => options.keptClasses.has(name))
      .map((name) => options.className?.(name) ?? name)
      .join(' ')
    // toned composes a caller's class into the part's own: an element takes
    // it as a prop, a bag through `with`.
    if (family) {
      if (tag !== 'div') props.push(`as="${tag}"`)
      if (kept) props.push(`className="${kept}"`)
    } else if (part)
      props.push(
        kept
          ? `{...s.${part}.with({ className: ${quote(kept)} })}`
          : `{...s.${part}}`,
      )
    else if (kept) props.push(`className="${kept}"`)
    for (const name of classes(node))
      if (options.stateClasses.has(name))
        props.push(`data-${stateName(name)}=""`)
    const hooks = classes(node).filter((name) => options.hookClasses?.has(name))
    if (hooks.length) props.push(`data-hook="${hooks.join(' ')}"`)
    if (node === section.root) props.push('data-toned-import=""')
    // A sketch has no variants: the element sets its parameters as the page did.
    if (values && !options.family)
      props.push(
        `style={${JSON.stringify(
          Object.fromEntries(
            Object.entries(values).map(([axis, value]) => [
              section.variants[axis]!.property,
              value,
            ]),
          ),
        )}}`,
      )
    for (const [name, value] of node.attrs) {
      if (name === 'class' || name === 'style') continue
      if (/^on/i.test(name)) {
        options.dropped.push({
          line: node.line,
          reason: `inline handler ${name} on <${node.tag}>`,
        })
        continue
      }
      const prop = reactName(name, node.tag)
      props.push(
        BOOLEAN.has(name) && (value === '' || value === name)
          ? prop
          : `${prop}=${attributeValue(value)}`,
      )
    }
    const name = family ? `${family}.${part}` : tag
    const open = `<${name}${props.length ? ` ${props.join(' ')}` : ''}`
    if (VOID.has(node.tag)) return `${indent}${open} />`
    const generated = section.generated.get(node)
    const inner = `${indent}  `
    const children: string[] = []
    const generatedSpan = (generatedPart: string, content: string) =>
      options.family
        ? `${inner}<${options.family}.${generatedPart} as="span" aria-hidden="true">${text(content)}</${options.family}.${generatedPart}>`
        : `${inner}<span {...s.${generatedPart}} aria-hidden="true">${text(content)}</span>`
    if (generated?.before)
      children.push(generatedSpan(generated.before.part, generated.before.text))
    children.push(...childLines(node, inner))
    if (generated?.after)
      children.push(generatedSpan(generated.after.part, generated.after.text))
    if (!children.length) return `${indent}${open} />`
    if (children.length === 1 && !children[0]!.trimStart().startsWith('<'))
      return `${indent}${open}>${children[0]!.trim()}</${name}>`
    return `${indent}${open}>\n${children.join('\n')}\n${indent}</${name}>`
  }

  const childLines = (node: HtmlElement, indent: string): string[] => {
    const nodes = node.children.filter(
      (child): child is Exclude<HtmlNode, { type: 'comment' }> =>
        child.type !== 'comment' &&
        (!section.only ||
          (child.type === 'element' && section.only.has(child))),
    )
    const lines: string[] = []
    nodes.forEach((child, index) => {
      if (child.type === 'element') {
        const out = element(child, indent)
        if (out) lines.push(out)
        return
      }
      let value = child.value.replace(/\s+/g, ' ')
      // Edge whitespace inside a block never renders; inside an inline
      // element it can (`$11.99<small> a month</small>`), so it stays.
      const edges = !INLINE.has(node.tag)
      if (edges && index === 0) value = value.trimStart()
      if (edges && index === nodes.length - 1) value = value.trimEnd()
      if (!value) return
      if (value === ' ') {
        if (!BLOCKS.has(node.tag)) lines.push(`${indent}{' '}`)
        return
      }
      lines.push(`${indent}${text(value)}`)
    })
    return lines
  }

  return element(root, options.family ? '      ' : '    ')
}

/** Text as a JSX child: plain when it can be, a string expression otherwise. */
function text(value: string) {
  return /[{}<>&"'`]|^\s|\s$/.test(value) ? `{${JSON.stringify(value)}}` : value
}

export interface SketchOptions extends MarkupOptions {
  sketchModule: string
}

/** One section's `*.sketch.tsx`. */
export function sketchSource(
  section: SketchSection,
  options: SketchOptions,
): string {
  const head = [
    `import { defineSketch } from ${quote(options.sketchModule)}`,
    '',
  ]
  if (Object.keys(section.states).length)
    head.push(
      '/** Local states the conditions read, by alias. */',
      `export const states = ${literal(section.states)} as const`,
      '',
    )
  if (Object.keys(section.media).length)
    head.push(
      '/** Media queries the brand declares, by the key the styles use. */',
      `export const media = ${literal(section.media)} as const`,
      '',
    )
  if (Object.keys(section.contexts).length)
    head.push(
      '/** Contexts the `@within` keys read. */',
      `export const contexts = ${literal(section.contexts)} as const`,
      '',
    )
  return [
    ...head,
    'export default defineSketch({',
    `  name: ${quote(section.name)},`,
    ...(['states', 'media', 'contexts'] as const)
      .filter((key) => Object.keys(section[key]).length)
      .map((key) => `  ${key},`),
    `  styles: ${literal(contextLists(section.styles), '  ')},`,
    '  Page: ({ s }) => (',
    sectionJsx(section, options),
    '  ),',
    '})',
    '',
  ].join('\n')
}

/** A section's component name: `sec-2` is `Sec2`. */
export const componentName = (section: string) =>
  section
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join('')
    .replace(/^(?=\d)/, 'S')

/** A section's stylesheet name: `sec-2` is `sec2Styles`. */
export const stylesName = (section: string) => {
  const name = componentName(section)
  return `${name[0]!.toLowerCase()}${name.slice(1)}Styles`
}

/** A rules tree with each part's provided contexts as the list `$context`
 * takes: the tree keeps several space-separated. */
function contextLists(rules: Rules): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(rules).map(([key, value]) => [
      key,
      typeof value === 'object'
        ? contextLists(value)
        : key === '$context' && value.includes(' ')
          ? value.split(' ')
          : value,
    ]),
  )
}

/** One section's `*.styles.ts`: its parts as a brand stylesheet of tokens. */
export function stylesSource(
  section: SketchSection,
  tokens: TokenRules | Record<string, TokenRules>,
  brandModule = './brand.ts',
  /** Each variant axis's part and the token rules of each of its values. */
  variants: Record<
    string,
    { part: string; values: Record<string, TokenRules> }
  > = {},
): string {
  const axes = Object.entries(variants)
  const sheet = `brand.stylesheet(${literal(tokens)})`
  if (!axes.length)
    return [
      `import { brand } from ${quote(brandModule)}`,
      '',
      `export const ${stylesName(section.name)} = ${sheet}`,
      '',
    ].join('\n')
  const schema = axes
    .map(
      ([axis, { values }]) =>
        `${axis}: ${Object.keys(values).map(quote).join(' | ')}`,
    )
    .join('; ')
  const rules = axes.flatMap(([axis, { part, values }]) =>
    Object.entries(values).map(
      ([value, rules]) =>
        `    [$.${axis}(${quote(value)})]: ${literal({ [part]: rules }, '    ')},`,
    ),
  )
  const defaults = axes
    .map(([axis, { values }]) => `${axis}: ${quote(Object.keys(values)[0]!)}`)
    .join(', ')
  return [
    "import type { Variants } from '@toned/core'",
    '',
    `import { brand } from ${quote(brandModule)}`,
    '',
    `export const ${stylesName(section.name)} = ${sheet}.variants(`,
    `  ($: Variants<{ ${schema} }>) => ({`,
    ...rules,
    '  }),',
    `  { defaults: { ${defaults} } },`,
    ')',
    '',
  ].join('\n')
}

/**
 * The page's `sheets.ts`: every section stylesheet, so a build can write
 * only the atoms, pseudo-element fields and animations the page uses.
 */
export function sheetsSource(sections: readonly string[]): string {
  const names = sections.map((section) => stylesName(section))
  return [
    ...sections.map(
      (section, i) =>
        `import { ${names[i]} } from ${quote(`./${section}.styles.ts`)}`,
    ),
    '',
    "/** The page's stylesheets: `buildStyles(brand, { subset: { sheets } })` writes only what they use. */",
    `export const sheets = [${names.join(', ')}]`,
    '',
  ].join('\n')
}

/** The element family each section component renders its parts with. */
const FAMILY = 'S'

/**
 * The built section's component: it renders no markup, only the classes of
 * its parts, for the scripts that build them to write.
 */
export function builtSource(section: SketchSection): string {
  const styles = stylesName(section.name)
  const parts = Object.entries(section.built ?? {})
    .map(
      ([key, part]) =>
        `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key)}: ${quote(part)}`,
    )
    .join(', ')
  return [
    "import { BuiltParts } from '@toned/react'",
    '',
    `import { ${styles} } from ${quote(`./${section.name}.styles.ts`)}`,
    '',
    "/** The classes of the parts the page's scripts build, published for them to write. */",
    `export function ${componentName(section.name)}() {`,
    `  return <BuiltParts sheet={${styles}} parts={{ ${parts} }} />`,
    '}',
    '',
  ].join('\n')
}

/** One section's component: the sketch's markup as its stylesheet's elements. */
export function componentSource(
  section: SketchSection,
  given: MarkupOptions,
): string {
  const options = { ...given, family: FAMILY }
  const styles = stylesName(section.name)
  const main = componentName(section.name)
  const extracted = componentsOf(section, options, main)
  const roots = [section.root, ...extracted.keys()]
  const component = (root: HtmlElement) => [
    `${root === section.root ? 'export ' : ''}function ${extracted.get(root) ?? main}() {`,
    '  return (',
    `    <${FAMILY}>`,
    sectionJsx(section, options, root, extracted),
    `    </${FAMILY}>`,
    '  )',
    '}',
  ]
  return [
    "import { createElements } from '@toned/react'",
    '',
    `import { ${styles} } from ${quote(`./${section.name}.styles.ts`)}`,
    '',
    `const ${FAMILY} = createElements(${styles})`,
    '',
    roots.map((root) => component(root).join('\n')).join('\n\n'),
    '',
  ].join('\n')
}

/** JSX lines one component renders, as the formatter prints them. */
export const COMPONENT_LINES = 100

/** The formatter's line width. */
const PRINT_WIDTH = 100

/**
 * The lines one emitted JSX line takes once formatted: a tag wider than the
 * print width breaks one attribute per line, between its opening and closing
 * lines, and text wraps at the width.
 */
export function printedLines(line: string): number {
  if (line.length <= PRINT_WIDTH) return 1
  const tag = /^\s*<([A-Za-z][\w.]*)/.exec(line)
  if (!tag) return Math.ceil(line.length / PRINT_WIDTH)
  let attributes = 0
  let depth = 0
  let quote = ''
  let inWord = false
  let i = tag[0].length
  for (; i < line.length; i++) {
    const c = line[i]!
    if (quote) {
      if (c === quote) quote = ''
      continue
    }
    if (depth > 0) {
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '"' || c === "'" || c === '`') quote = c
      continue
    }
    if (c === '>' || (c === '/' && line[i + 1] === '>')) break
    if (c === '"' || c === "'") quote = c
    else if (c === '{') {
      depth++
      if (!inWord) attributes++
      inWord = true
    } else if (/\s/.test(c)) inWord = false
    else if (!inWord) {
      attributes++
      inWord = true
    }
  }
  const rest = line.slice(i).replace(/^\/?>/, '')
  return attributes + 2 + (rest.trim() ? 2 : 0)
}

/**
 * The parts of a long section that become components of their own, in
 * document order: while a component renders more than `COMPONENT_LINES`, its
 * largest subtree that fits the budget moves into a component, named for its
 * part, so each stays readable and the page keeps its exact markup.
 */
function componentsOf(
  section: SketchSection,
  options: MarkupOptions,
  main: string,
): Map<HtmlElement, string> {
  const extracted = new Map<HtmlElement, string>()
  const names = new Set([main])
  const size = (root: HtmlElement) =>
    sectionJsx(section, options, root, extracted)
      .split('\n')
      .reduce((sum, line) => sum + printedLines(line), 0)
  const below = (root: HtmlElement): HtmlElement[] =>
    root.children.flatMap((child) =>
      child.type !== 'element' || child.tag === 'script' || extracted.has(child)
        ? []
        : [child, ...below(child)],
    )
  const name = (node: HtmlElement) => {
    const part = section.partOf.get(node)
    const base = part
      ? part.startsWith(main)
        ? part
        : `${main}${part}`
      : `${main}${componentName(node.tag)}`
    let unique = base
    for (let n = 2; names.has(unique); n++) unique = `${base}${n}`
    names.add(unique)
    return unique
  }
  const fit = (root: HtmlElement) => {
    while (size(root) > COMPONENT_LINES) {
      let best: { node: HtmlElement; lines: number } | undefined
      for (const node of below(root)) {
        const lines = size(node)
        if (
          lines <= COMPONENT_LINES &&
          lines > 1 &&
          (!best || lines > best.lines)
        )
          best = { node, lines }
      }
      if (!best) return
      extracted.set(best.node, name(best.node))
    }
  }
  fit(section.root)
  // Document order: a component's own components follow it.
  const order = [...walkElements(section.root)].filter((node) =>
    extracted.has(node),
  )
  return new Map(order.map((node) => [node, extracted.get(node)!]))
}

function* walkElements(node: HtmlElement): Generator<HtmlElement> {
  yield node
  for (const child of node.children)
    if (child.type === 'element') yield* walkElements(child)
}

/** An element's attributes as React props, `class` and `style` aside. */
const reactProps = (node: HtmlElement): Record<string, string> =>
  Object.fromEntries(
    node.attrs
      .filter(([name]) => name !== 'class' && name !== 'style')
      .map(([name, value]) => [reactName(name, node.tag), value]),
  )

const textOf = (node: HtmlElement) =>
  node.children
    .map((child) => (child.type === 'text' ? child.value : ''))
    .join('')

/**
 * The page: its sections in body order, under the page's own `<main>`. A
 * body-level element that is neither a section nor `<main>` is a script,
 * style or template the route carries, so it is not repeated here.
 */
export function pageSource(
  sections: { name: string; element: HtmlElement }[],
  body: HtmlElement | undefined,
  /** Whether the page publishes the classes of parts its scripts build. */
  built = false,
): string {
  const names = new Map(
    sections.map((section) => [section.element, componentName(section.name)]),
  )
  const lines = (node: HtmlElement, indent: string): string[] =>
    node.children.flatMap((child) => {
      if (child.type !== 'element') return []
      const name = names.get(child)
      if (name) return [`${indent}<${name} />`]
      if (child.tag !== 'main') return []
      const attributes = Object.entries(reactProps(child))
        .map(([prop, value]) => ` ${prop}=${attributeValue(value)}`)
        .join('')
      return [
        `${indent}<main${attributes}>`,
        ...lines(child, `${indent}  `),
        `${indent}</main>`,
      ]
    })
  const used = [...names.values()].sort()
  return [
    ...(built ? ["import { Built } from './built.tsx'"] : []),
    ...used.map(
      (name) =>
        `import { ${name} } from ${quote(`./${sections.find((s) => componentName(s.name) === name)!.name}.tsx`)}`,
    ),
    '',
    'export function Page() {',
    '  return (',
    '    <>',
    ...(built ? ['      <Built />'] : []),
    ...(body ? lines(body, '      ') : []),
    '    </>',
    '  )',
    '}',
    '',
  ].join('\n')
}

/**
 * The page's head as data, in the shape a router's head takes: the title,
 * meta and links in document order, and the scripts. An inline head script
 * runs before first paint, so it stays a head script, rewritten like the
 * effects, and so does an external one that blocks parsing in the head. Any
 * other external script ran once the markup was parsed and may change it, so
 * the effects load it after the inline scripts and the head only preloads it. A
 * stylesheet the import read is left out: its rules are the brand and the
 * structural CSS.
 */
export function headSource(
  pageName: string,
  page: Page,
  imported: (href: string) => boolean,
  inlineHead: ReadonlyMap<number, string>,
): string {
  const head = {
    htmlAttributes: reactProps(page.root),
    bodyAttributes: page.body ? reactProps(page.body) : {},
    title: '',
    meta: [] as Record<string, string>[],
    links: [] as Record<string, string>[],
    scripts: [] as Record<string, string>[],
  }
  for (const node of page.head?.children ?? []) {
    if (node.type !== 'element') continue
    if (node.tag === 'title') head.title = textOf(node)
    else if (node.tag === 'meta') head.meta.push(reactProps(node))
    else if (node.tag === 'link') {
      const rel = (attr(node, 'rel') ?? '').split(/\s+/)
      const href = attr(node, 'href')
      if (!(rel.includes('stylesheet') && href && imported(href)))
        head.links.push(reactProps(node))
    }
  }
  for (const script of page.scripts) {
    if (script.src && script.head && !script.deferred)
      head.scripts.push({
        ...(script.type ? { type: script.type } : {}),
        src: script.src,
      })
    // A browser finds a script the page writes in its body only once the
    // bytes reach it; preloaded in the head it would take bandwidth from the
    // first paint. The effects load it once the document is parsed.
    else if (script.src && script.head)
      head.links.push(
        script.type === 'module'
          ? { rel: 'modulepreload', href: script.src }
          : { rel: 'preload', as: 'script', href: script.src },
      )
    else if (inlineHead.has(script.line))
      head.scripts.push({ children: inlineHead.get(script.line)! })
  }
  return [
    `/** The head of ${pageName}, in document order: what the route renders in <head>. */`,
    `export const head = ${literal(head)}`,
    '',
  ].join('\n')
}

/**
 * The structural stylesheet. Rules for elements a script builds sit in one
 * cascade layer, below every unlayered part: an element the markup holds keeps
 * its part, and a built element, which carries none, gets the page's own
 * cascade among those rules. Values read the page's substituted root
 * variables.
 */
export function structuralCss(
  rules: SourceRule[],
  reasons: ReadonlyMap<number, string>,
  dynamic: Dynamic,
  className: (name: string) => string = (name) => name,
  options: {
    /** A declaration's value as the page reads it. */
    value?: (declaration: SourceDeclaration) => string
    /** By rule id: the declarations the built elements' layer writes, with why. */
    layered?: ReadonlyMap<number, ReadonlyMap<number, string>>
  } = {},
): string {
  const value = options.value ?? ((declaration) => declaration.value)
  const layered = options.layered ?? new Map()
  const write = (
    pick: (rule: SourceRule) => ReadonlyMap<number, string> | undefined,
  ): string[] => {
    const lines: string[] = []
    const open: string[] = []
    const pad = (depth: number) => '  '.repeat(depth)
    for (const rule of rules) {
      const why = pick(rule)
      const declarations = rule.declarations.filter((d) => why?.has(d.id))
      if (!why || !declarations.length) continue
      const list =
        rule.kind === 'style'
          ? parseSelectorList(rule.selector).map((complex) =>
              structuralSelector(complex, dynamic, className),
            )
          : [rule.selector]
      // A list that reads :has() is written one rule per selector: for
      // browsers without :has() the minifier wraps such a list in :is(),
      // which Chrome cannot file by class and tries against every element.
      const selectors = list.some((item) => item.includes(':has('))
        ? list
        : [list.join(', ')]
      // Consecutive rules share their at-rule blocks: keyframes stay whole.
      let common = 0
      while (common < open.length && open[common] === rule.atRules[common])
        common++
      while (open.length > common) {
        open.pop()
        lines.push(`${pad(open.length)}}`)
      }
      if (lines.length) lines.push('')
      for (const at of rule.atRules.slice(common)) {
        lines.push(`${pad(open.length)}${at} {`)
        open.push(at)
      }
      const indent = pad(open.length)
      const apart = transformsApart(declarations.map((d) => d.property))
      lines.push(
        `${indent}/* ${[...new Set(declarations.map((d) => why.get(d.id)!))].join('; ')} (line ${rule.line}) */`,
        ...selectors.flatMap((selector) => [
          `${indent}${selector} {`,
          ...declarations.map(
            (d: SourceDeclaration) =>
              `${indent}  ${d.property}: ${apart(d.property, value(d))}${d.important ? ' !important' : ''};`,
          ),
          `${indent}}`,
        ]),
      )
    }
    while (open.length) {
      open.pop()
      lines.push(`${pad(open.length)}}`)
    }
    return lines
  }
  const rest = write((rule) => {
    const inLayer = layered.get(rule.id)
    if (!inLayer) return reasons
    const own = rule.declarations.filter(
      (d) => reasons.has(d.id) && !inLayer.has(d.id),
    )
    return new Map(own.map((d) => [d.id, reasons.get(d.id)!]))
  })
  const built = write((rule) => layered.get(rule.id))
  const lines = [...rest]
  if (built.length) {
    if (lines.length) lines.push('')
    lines.push(
      '@layer toned-built {',
      ...built.map((line) => (line ? `  ${line}` : line)),
      '}',
    )
  }
  return `${lines.join('\n')}\n`
}

export type EffectScript = {
  line: number
  code: string
  /** Set when the script cannot run inside a function. */
  skipped?: string
}

/** An external script the effects load, by its address as the page wrote it. */
export type ExternalScript = { src: string; module: boolean }

/** The external scripts the effects load: all but those that block parsing in the head. */
export const externalScripts = (page: Page): ExternalScript[] =>
  page.scripts
    .filter((script) => script.src && !(script.head && !script.deferred))
    .map((script) => ({
      src: script.src!,
      module: script.type === 'module',
    }))

/**
 * Loads the external scripts in document order, a module by `import()` and a
 * classic script by a script element, and reports one that fails as the
 * browser reports an uncaught error, going on to the next.
 */
const loadSource = (external: ExternalScript[]): string[] =>
  external.length
    ? [
        '  // The external scripts, in document order, after the inline ones. Each',
        '  // ran once the markup was parsed and may change it; before hydration a',
        '  // change makes React render the page again without it. The head',
        '  // preloads each one.',
        '  void (async () => {',
        '    for (const [src, module] of [',
        ...external.map(
          (script) => `      [${literal(script.src)}, ${script.module}],`,
        ),
        '    ])',
        '      await (',
        '        module',
        '          ? import(/* @vite-ignore */ src)',
        '          : new Promise((resolve, reject) => {',
        "              const script = document.createElement('script')",
        '              script.src = src',
        '              script.onload = resolve',
        '              script.onerror = reject',
        '              document.body.append(script)',
        '            })',
        '      ).catch(reportError)',
        '  })()',
      ]
    : []

/** The inline scripts as one effect, state class toggles rewritten, then the external scripts. */
export function effectsSource(
  page: string,
  scripts: EffectScript[],
  external: ExternalScript[] = [],
): string {
  const body = scripts
    .filter((script) => !script.skipped && script.code.trim())
    .map(
      (script) =>
        `  // ${page} line ${script.line}\n  {\n${script.code
          .trim()
          .replace(/^/gm, '    ')}\n  }`,
    )
  return [
    '/**',
    ` * The inline scripts of ${page}, in document order. Class toggles on`,
    ' * states are rewritten as data attributes. Run them once the markup is in',
    ' * the document: in a static page, as the page ran them, this text and',
    ' * `runEffects()` in an inline module script at the end of the body; in a',
    ' * page that hydrates, after it mounts.',
    " * The page's own JavaScript, as it ran there; a head script is in head.ts.",
    ' */',
    'const ran = new WeakSet()',
    '',
    'export function runEffects() {',
    '  // The scripts ran once per page load. A second mount of the same markup',
    "  // (React's StrictMode) skips them; a fresh render of the page runs them.",
    "  const page = document.querySelector('[data-toned-import]')",
    '  if (page) {',
    '    if (ran.has(page)) return',
    '    ran.add(page)',
    '  }',
    ...body,
    ...loadSource(external),
    '}',
    '',
  ].join('\n')
}

/** The vocabulary as data, the shape `--system` reads back. */
export const vocabularySource = (vocab: Vocabulary) =>
  [
    '/** The tokens this import found; `toned import --system` reads this export. */',
    `export const vocabulary = ${literal(vocab)}`,
    '',
  ].join('\n')

/** A `defineSiteSystem` brand for the vocabulary, with its variable values. */
export function brandSource(
  vocab: Vocabulary,
  id: string,
  contexts: Record<string, unknown>,
  states: Record<string, string>,
  media: Record<string, string> = {},
  runtime: string[] = [],
  animations: Record<string, unknown> = {},
  parameters: Record<string, unknown> = {},
  document: DocumentLayer = {},
): string {
  const durations = { ...vocab.durations }
  if (durations['base'] === undefined) durations['base'] = 320
  const materials = Object.fromEntries(
    Object.entries(vocab.materials).map(([name, filter]) => [
      name,
      { backdropFilter: filter },
    ]),
  )
  const type = Object.fromEntries(
    Object.entries(vocab.type).map(([name, role]) => [
      name,
      {
        ...role,
        ...(role.fontFamily
          ? { fontFamily: fontVariable(vocab, role.fontFamily) }
          : {}),
      },
    ]),
  )
  const offScale = vocab.alphas.filter(
    (alpha) => !DEFAULT_ALPHA_STEPS.includes(alpha),
  )
  const brand = {
    id,
    colors: Object.keys(vocab.colors),
    fonts: Object.keys(vocab.fonts),
    type,
    radii: vocab.radii,
    shadows: vocab.shadows,
    materials,
    widths: vocab.widths,
    fluid: vocab.fluid,
    grids: {},
    ease: vocab.ease || 'ease',
    durations,
    ...(vocab.properties && Object.keys(vocab.properties).length
      ? { properties: vocab.properties }
      : {}),
    ...(vocab.steps?.length ? { steps: vocab.steps } : {}),
    ...(offScale.length ? { alphas: offScale } : {}),
    ...(vocab.backgrounds ? { backgrounds: vocab.backgrounds } : {}),
    ...(vocab.transitions ? { transitions: vocab.transitions } : {}),
    ...(vocab.rules ? { rules: vocab.rules } : {}),
    ...(vocab.sizes ? { sizes: vocab.sizes } : {}),
    ...(vocab.values ? { values: vocab.values } : {}),
  }
  const body = literal(brand)
    .slice(0, -2)
    .concat(
      `\n  animations: defineAnimations(${literal(animations, '  ')}),${
        Object.keys(media).length ? `\n  media: ${literal(media, '  ')},` : ''
      }${
        Object.keys(states).length
          ? `\n  states: ${literal(states, '  ')},`
          : ''
      }${
        Object.keys(contexts).length
          ? `\n  contexts: ${literal(contexts, '  ')},`
          : ''
      }${runtime.length ? `\n  variables: ${literal(runtime, '  ')},` : ''}${
        Object.keys(parameters).length
          ? `\n  parameters: ${literal(parameters, '  ')},`
          : ''
      }${
        Object.keys(document).length
          ? `\n  document: ${literal(document, '  ')},`
          : ''
      }\n}`,
    )
  const variables = {
    ...Object.fromEntries(
      Object.entries(vocab.colors).map(([name, value]) => [
        `--color-${name}`,
        value,
      ]),
    ),
    ...Object.fromEntries(
      Object.entries(vocab.fonts).map(([name, value]) => [
        `--font-${name}`,
        value,
      ]),
    ),
  }
  return [
    "import { defineAnimations } from '@toned/core'",
    "import { defineSiteSystem } from '@toned/systems/site'",
    '',
    `export const brand = defineSiteSystem(${body})`,
    '',
    '/** The `--color-*` and `--font-*` values the brand reads. */',
    `export const variables = ${literal(variables)} as const`,
    '',
  ].join('\n')
}

const fontVariable = (vocab: Vocabulary, family: string) => {
  const name = Object.entries(vocab.fonts).find(
    ([, value]) => value === family,
  )?.[0]
  return name ? `var(--font-${name})` : family
}
