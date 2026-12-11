/**
 * Read a page: its element tree, its stylesheets and scripts in document
 * order, its inline style attributes, and its top-level sections.
 */
import { parse } from 'parse5'
import type { DefaultTreeAdapterTypes as T } from 'parse5'

export type HtmlElement = {
  type: 'element'
  /** Document order, unique within the page. */
  id: number
  tag: string
  attrs: [string, string][]
  children: HtmlNode[]
  parent?: HtmlElement
  line: number
}
export type HtmlText = { type: 'text'; value: string }
export type HtmlComment = { type: 'comment'; value: string }
export type HtmlNode = HtmlElement | HtmlText | HtmlComment

export type StyleBlock = { text: string; line: number; id?: string }
export type ScriptBlock = {
  text: string
  line: number
  id?: string
  src?: string
  type?: string
  /** In `<head>`: it runs before the body is parsed, so before first paint. */
  head: boolean
  /** A module, `defer` or `async`: it runs once the markup is parsed, or whenever it loads, not where it stands. */
  deferred: boolean
}
export type Section = {
  name: string
  element: HtmlElement
  /**
   * The elements the section styles, when not every one under `element`: the
   * document section is `<html>` and `<body>` alone.
   */
  elements?: HtmlElement[]
}

export type Page = {
  root: HtmlElement
  head?: HtmlElement
  body?: HtmlElement
  styles: StyleBlock[]
  links: { href: string; line: number }[]
  scripts: ScriptBlock[]
  inlineStyles: { element: HtmlElement; value: string; line: number }[]
  sections: Section[]
}

export const attr = (element: HtmlElement, name: string) =>
  element.attrs.find(([key]) => key === name)?.[1]

export const classes = (element: HtmlElement): string[] =>
  (attr(element, 'class') ?? '').split(/\s+/).filter(Boolean)

const NOT_CONTENT = new Set([
  'script',
  'style',
  'link',
  'template',
  'noscript',
  'meta',
])

const kebab = (text: string) =>
  text
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()

export const readPage = (html: string): Page => {
  // Parsed as a browser without scripts parses it, so <noscript> content is
  // markup the importer can style and write as elements.
  const document = parse(html, {
    sourceCodeLocationInfo: true,
    scriptingEnabled: false,
  })
  let next = 0
  const page: Page = {
    root: undefined as unknown as HtmlElement,
    styles: [],
    links: [],
    scripts: [],
    inlineStyles: [],
    sections: [],
  }

  const textOf = (node: T.Element) =>
    node.childNodes
      .map((child) => ('value' in child ? child.value : ''))
      .join('')

  const inHead = (element?: HtmlElement): boolean =>
    !!element && (element.tag === 'head' || inHead(element.parent))
  const inNoscript = (element?: HtmlElement): boolean =>
    !!element && (element.tag === 'noscript' || inNoscript(element.parent))

  const convert = (node: T.Element, parent?: HtmlElement): HtmlElement => {
    const location = node.sourceCodeLocation
    const element: HtmlElement = {
      type: 'element',
      id: next++,
      tag: node.tagName,
      attrs: node.attrs.map((a) => [
        a.prefix ? `${a.prefix}:${a.name}` : a.name,
        a.value,
      ]),
      children: [],
      parent,
      line: location?.startLine ?? 0,
    }
    const contentLine = location?.startTag?.endLine ?? element.line
    if (node.tagName === 'style') {
      if (inNoscript(parent))
        throw new Error(
          `<style> inside <noscript> (line ${element.line}) applies only without scripts; the importer has no form for a stylesheet that only no-JS pages load`,
        )
      page.styles.push({
        text: textOf(node),
        line: contentLine,
        id: attr(element, 'id'),
      })
    } else if (node.tagName === 'script') {
      const src = attr(element, 'src')
      page.scripts.push({
        text: textOf(node),
        line: contentLine,
        id: attr(element, 'id'),
        src,
        type: attr(element, 'type'),
        head: inHead(parent),
        deferred:
          attr(element, 'type') === 'module' ||
          attr(element, 'defer') !== undefined ||
          attr(element, 'async') !== undefined,
      })
    } else if (node.tagName === 'link') {
      const rel = (attr(element, 'rel') ?? '').split(/\s+/)
      const href = attr(element, 'href')
      if (rel.includes('stylesheet') && href && inNoscript(parent))
        throw new Error(
          `<link rel="stylesheet"> inside <noscript> (line ${element.line}) applies only without scripts; the importer has no form for a stylesheet that only no-JS pages load`,
        )
      if (rel.includes('stylesheet') && href)
        page.links.push({ href, line: element.line })
    }
    const style = attr(element, 'style')
    if (style !== undefined)
      page.inlineStyles.push({ element, value: style, line: element.line })

    for (const child of node.childNodes) {
      if (child.nodeName === '#text') {
        element.children.push({
          type: 'text',
          value: (child as T.TextNode).value,
        })
      } else if (child.nodeName === '#comment') {
        element.children.push({
          type: 'comment',
          value: (child as T.CommentNode).data,
        })
      } else if ('tagName' in child) {
        element.children.push(convert(child, element))
      }
    }
    return element
  }

  const html5 = document.childNodes.find(
    (node): node is T.Element => 'tagName' in node && node.tagName === 'html',
  )
  if (!html5) throw new Error('the page has no <html> element')
  page.root = convert(html5)

  const child = (tag: string) =>
    page.root.children.find(
      (node): node is HtmlElement =>
        node.type === 'element' && node.tag === tag,
    )
  const body = child('body')
  page.head = child('head')
  page.body = body
  const top: HtmlElement[] = []
  for (const node of body?.children ?? []) {
    if (node.type !== 'element' || NOT_CONTENT.has(node.tag)) continue
    if (node.tag === 'main') {
      for (const child of node.children) {
        if (child.type === 'element' && !NOT_CONTENT.has(child.tag))
          top.push(child)
      }
    } else top.push(node)
  }
  const used = new Map<string, number>()
  used.set('document', 1)
  for (const element of top) {
    const base =
      kebab(attr(element, 'id') ?? '') ||
      kebab(classes(element)[0] ?? '') ||
      kebab(attr(element, 'aria-labelledby') ?? '') ||
      element.tag
    const count = (used.get(base) ?? 0) + 1
    used.set(base, count)
    page.sections.push({
      name: count === 1 ? base : `${base}-${count}`,
      element,
    })
  }
  // Last, so each content section keeps its place in the page.
  if (body)
    page.sections.push({
      name: 'document',
      element: page.root,
      elements: [page.root, body],
    })
  return page
}

/** Every element under `root`, root included, in document order. */
export const walk = function* (root: HtmlElement): Generator<HtmlElement> {
  yield root
  for (const child of root.children)
    if (child.type === 'element') yield* walk(child)
}
