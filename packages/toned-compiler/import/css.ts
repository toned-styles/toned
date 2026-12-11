/**
 * The source stylesheet as rules and declarations, verbatim.
 *
 * Guarantee 4 counts source declarations, so this reads the text itself rather
 * than a normalised tree: a parser that merges longhands, drops duplicates or
 * rewrites colours would change what is being counted. Values are kept exactly
 * as written (lightningcss types them later, in `values.ts`).
 *
 * @module import/css
 */

export type RuleKind = 'style' | 'keyframes' | 'font-face' | 'at-block'

export interface SourceDeclaration {
  /** Position in document order, unique across the page. */
  id: number
  ruleId: number
  /** `style:<n>` for the n-th `<style>`, `inline` for a style attribute. */
  origin: string
  /** 1-based line in the HTML file. */
  line: number
  /** The rule's selector list as written; for a style attribute, the element. */
  selector: string
  /** Enclosing at-rule preludes, outermost first (`@media (max-width: 640px)`). */
  atRules: string[]
  kind: RuleKind
  /** Lowercased, except custom properties. */
  property: string
  value: string
  important: boolean
  /** The shorthand this longhand was split from, and the id of the group's
   * first longhand: the group together sets all of the shorthand. */
  splitFrom?: { property: string; group: number }
}

export interface SourceRule {
  id: number
  origin: string
  line: number
  selector: string
  atRules: string[]
  kind: RuleKind
  declarations: SourceDeclaration[]
  /** The selector list the page wrote, when this rule is one selector of it. */
  list?: string
}

export interface ParseOptions {
  origin: string
  /** The line the text starts on in the HTML file. */
  line: number
  /** Parse the text as a style attribute's declarations on this element. */
  inline?: string
  firstId?: number
  firstRuleId?: number
}

/** Grouping at-rules whose blocks hold rules. */
const GROUPS =
  /^@(media|supports|container|layer|document|scope|starting-style)\b/i

/** A block that sets an `animation` property. */
const ANIMATES = /(?:^|[;{\s])animation(?:-[a-z-]+)?\s*:/i

export function parseStylesheet(text: string, options: ParseOptions) {
  const source = stripComments(text)
  const lineAt = lineIndex(source, options.line)
  const rules: SourceRule[] = []
  const declarations: SourceDeclaration[] = []
  let nextId = options.firstId ?? 0
  let nextRule = options.firstRuleId ?? 0

  const addRule = (
    selector: string,
    atRules: string[],
    kind: RuleKind,
    start: number,
    body: string,
    bodyStart: number,
    parent?: string,
    list?: string,
  ) => {
    const rule: SourceRule = {
      id: nextRule++,
      origin: options.origin,
      line: lineAt(start),
      selector,
      atRules,
      kind,
      declarations: [],
      ...(list !== undefined && { list }),
    }
    rules.push(rule)
    for (const item of splitBlock(body, bodyStart)) {
      if (item.type === 'rule') {
        // CSS nesting: a nested rule resolves `&`, or descends from its parent.
        const nested = splitList(item.prelude)
          .map((part) =>
            part.includes('&')
              ? part.replaceAll('&', parent ?? selector)
              : `${parent ?? selector} ${part}`,
          )
          .join(', ')
        addRule(
          nested,
          atRules,
          kind,
          item.start,
          item.body,
          item.bodyStart,
          nested,
        )
        continue
      }
      const colon = item.text.indexOf(':')
      if (colon < 0) continue
      const name = item.text.slice(0, colon).trim()
      let value = item.text.slice(colon + 1).trim()
      const important = /!\s*important\s*$/i.test(value)
      if (important) value = value.replace(/!\s*important\s*$/i, '').trim()
      const property = name.startsWith('--') ? name : name.toLowerCase()
      const split = property === 'font' ? fontLonghands(value) : undefined
      const longhands = split ?? [[property, value] as const]
      const group = nextId
      for (const [longhand, part] of longhands) {
        const declaration: SourceDeclaration = {
          id: nextId++,
          ruleId: rule.id,
          origin: options.origin,
          line: lineAt(item.start),
          selector,
          atRules,
          kind,
          property: longhand,
          value: part,
          important,
          ...(split ? { splitFrom: { property, group } } : {}),
        }
        rule.declarations.push(declaration)
        declarations.push(declaration)
      }
    }
  }

  const walk = (
    body: string,
    offset: number,
    atRules: string[],
    keyframes: boolean,
  ) => {
    for (const item of splitBlock(body, offset)) {
      if (item.type !== 'rule') continue
      const prelude = item.prelude.replace(/\s+/g, ' ').trim()
      if (keyframes) {
        addRule(
          prelude,
          atRules,
          'keyframes',
          item.start,
          item.body,
          item.bodyStart,
        )
      } else if (GROUPS.test(prelude)) {
        walk(item.body, item.bodyStart, [...atRules, prelude], false)
      } else if (/^@(-webkit-)?keyframes\b/i.test(prelude)) {
        walk(item.body, item.bodyStart, [...atRules, prelude], true)
      } else if (/^@font-face\b/i.test(prelude)) {
        addRule(
          prelude,
          atRules,
          'font-face',
          item.start,
          item.body,
          item.bodyStart,
        )
      } else if (prelude.startsWith('@')) {
        addRule(
          prelude,
          atRules,
          'at-block',
          item.start,
          item.body,
          item.bodyStart,
        )
      } else {
        // An animation property means what the animation its element plays
        // makes of it, so each selector of a list gets a declaration of its
        // own: the same CSS, written as a rule per selector.
        const selectors = ANIMATES.test(item.body)
          ? splitList(prelude)
          : [prelude]
        for (const selector of selectors)
          addRule(
            selector.trim(),
            atRules,
            'style',
            item.start,
            item.body,
            item.bodyStart,
            undefined,
            selectors.length > 1 ? prelude.trim() : undefined,
          )
      }
    }
  }

  if (options.inline !== undefined)
    addRule(options.inline, [], 'style', 0, source, 0)
  else walk(source, 0, [], false)
  return { rules, declarations, nextId, nextRule }
}

type BlockItem =
  | { type: 'declaration'; text: string; start: number }
  | {
      type: 'rule'
      prelude: string
      body: string
      start: number
      bodyStart: number
    }

/**
 * One block level: declarations (split on `;`) and nested `prelude { body }`
 * rules, with strings, brackets and parentheses respected.
 */
function splitBlock(text: string, offset: number): BlockItem[] {
  const items: BlockItem[] = []
  let start = 0
  let depth = 0
  let quote = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (depth === 0 && c === ';') {
      pushDeclaration(items, text.slice(start, i), offset + start)
      start = i + 1
    } else if (depth === 0 && c === '{') {
      const end = matchBrace(text, i)
      const prelude = text.slice(start, i)
      items.push({
        type: 'rule',
        prelude: prelude.trim(),
        body: text.slice(i + 1, end),
        start: offset + start + (prelude.length - prelude.trimStart().length),
        bodyStart: offset + i + 1,
      })
      i = end
      start = end + 1
    }
  }
  pushDeclaration(items, text.slice(start), offset + start)
  return items
}

function pushDeclaration(items: BlockItem[], raw: string, at: number) {
  const text = raw.trim()
  if (!text) return
  items.push({ type: 'declaration', text, start: at + raw.indexOf(text[0]!) })
}

function matchBrace(text: string, open: number): number {
  let depth = 0
  let quote = ''
  for (let i = open; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return text.length
}

/** Comments become spaces of the same length, so offsets and lines hold. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    comment.replace(/[^\n]/g, ' '),
  )
}

function lineIndex(text: string, firstLine: number) {
  const breaks: number[] = []
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') breaks.push(i)
  return (offset: number) => {
    let lo = 0
    let hi = breaks.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (breaks[mid]! < offset) lo = mid + 1
      else hi = mid
    }
    return firstLine + lo
  }
}

/** Splits a comma-separated list at the top level (selector lists, transitions). */
export function splitList(text: string, separator = ','): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (depth === 0 && c === separator) {
      out.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(text.slice(start).trim())
  return out.filter(Boolean)
}

const FONT_SIZES =
  /^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$/i
const isFontSize = (word: string) =>
  /^[\d.]+[a-z%]/i.test(word) ||
  /^(clamp|min|max|calc)\(/i.test(word) ||
  FONT_SIZES.test(word)

/** Top-level words of a value, with their offsets: brackets and quotes kept whole. */
function topWords(value: string): { word: string; start: number }[] {
  const out: { word: string; start: number }[] = []
  let depth = 0
  let quote = ''
  let start = -1
  for (let i = 0; i <= value.length; i++) {
    const char = value[i]
    if (quote) {
      if (char === quote) quote = ''
      continue
    }
    if (char === undefined || (depth === 0 && /\s/.test(char))) {
      if (start >= 0) out.push({ word: value.slice(start, i), start })
      start = -1
      continue
    }
    if (start < 0) start = i
    if (char === '"' || char === "'") quote = char
    else if (char === '(') depth++
    else if (char === ')') depth--
  }
  return out
}

/**
 * The longhands a `font` shorthand sets, or undefined for one it cannot split
 * (a keyword or a variable standing for all of it). The shorthand resets the
 * style, weight and line height it leaves out, so each is written.
 */
export function fontLonghands(
  value: string,
): (readonly [string, string])[] | undefined {
  const parts = topWords(value)
  const at = parts.findIndex(({ word }) => isFontSize(word.split('/')[0]!))
  if (at < 0 || at === parts.length - 1) return undefined
  let style = 'normal'
  let weight = 'normal'
  for (const { word } of parts.slice(0, at)) {
    if (/^(italic|oblique)/i.test(word)) style = word
    else if (/^([1-9]00|bold|bolder|lighter)$/i.test(word)) weight = word
    else if (
      !/^(normal|small-caps|(semi-|extra-|ultra-)?(condensed|expanded))$/i.test(
        word,
      )
    )
      return undefined
  }
  const [size, lineHeight = 'normal'] = parts[at]!.word.split('/')
  const family = value.slice(parts[at + 1]!.start).trim()
  return [
    ['font-style', style],
    ['font-weight', weight],
    ['font-size', size!],
    ['line-height', lineHeight],
    ['font-family', family],
  ]
}
