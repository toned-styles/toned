/**
 * Inline scripts: what they change at runtime, and their rewrite.
 *
 * A class that a script adds, removes or toggles is a state. In toned a state
 * is a data attribute, so `classList` calls on a state class become
 * `toggleAttribute('data-<state>', …)`. Everything else is left byte for
 * byte. A call that cannot be rewritten safely is listed with its reason.
 */

import type { BuiltPlaces, Placed } from './selector.ts'
import { parseSelectorList, stateName } from './selector.ts'

export type ScriptDynamic = {
  /** Every class name a script adds, removes, toggles, replaces or tests. */
  stateClasses: Set<string>
  /** The subset set on `<html>` or `<body>`: document contexts. */
  documentClasses: Set<string>
  /** Attributes a script writes: `aria-*`, `data-*`, `hidden` and friends. */
  dynamicAttributes: Set<string>
  /** The subset written on `<html>` or `<body>`: valued document contexts. */
  documentAttributes: Set<string>
  /**
   * What a script may build: `.class` for each class it writes (markup in a
   * string, `className`, `classList`) and each tag it creates.
   */
  built: Set<string>
  /** The markup it builds, and where it puts it. */
  placed: BuiltPlaces
  /** Some script writes CSS animation text, so what it builds may play one. */
  animatesBuilt: boolean
}

export type Unrewritten = { line: number; reason: string }

export type RewriteResult = {
  code: string
  rewritten: number
  unrewritten: Unrewritten[]
}

const CLASS_LIST =
  /\.classList\s*\.\s*(add|remove|toggle|contains|replace)\s*\(/g
const ATTRIBUTE_CALL =
  /\.(?:setAttribute|toggleAttribute|removeAttribute)\s*\(\s*(['"`])([\w:-]+)\1/g
const DATASET =
  /\.dataset\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*(['"])([\w-]+)\2\s*\])\s*=(?!=)/g
const PROPERTY = /\.(hidden|open|disabled|checked)\s*=(?!=)/g
const CLASS_NAME = /\.className\s*=(?!=)/g
const DOCUMENT_RECEIVER = /^document\s*\.\s*(documentElement|body)$/

const kebab = (name: string) =>
  name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

/** The index of the bracket that closes the one at `open`, or -1. */
const closing = (code: string, open: number): number => {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
  const stack: string[] = []
  for (let i = open; i < code.length; i++) {
    const c = code[i]!
    const skipped = skipOpaque(code, i)
    if (skipped >= i) {
      i = skipped
      continue
    }
    if (pairs[c]) stack.push(pairs[c])
    else if (c === ')' || c === ']' || c === '}') {
      if (stack.pop() !== c) return -1
      if (stack.length === 0) return i
    }
  }
  return -1
}

const skipString = (code: string, start: number): number => {
  const quote = code[start]
  for (let i = start + 1; i < code.length; i++) {
    if (code[i] === '\\') i++
    else if (code[i] === quote) return i
  }
  return code.length
}

/**
 * The index of the last character of the string or comment that starts at
 * `start`, or `start - 1` when none does. Scanners step over both: a quote in
 * a comment (`// the ring's metal`) opens no string, and a brace in either
 * opens no block.
 */
const skipOpaque = (code: string, start: number): number => {
  const c = code[start]
  if (c === "'" || c === '"' || c === '`') return skipString(code, start)
  if (c === '/' && code[start + 1] === '/') {
    const end = code.indexOf('\n', start)
    return end < 0 ? code.length : end - 1
  }
  if (c === '/' && code[start + 1] === '*') {
    const end = code.indexOf('*/', start + 2)
    return end < 0 ? code.length : end + 1
  }
  return start - 1
}

/** The start of the member expression that ends just before `end`. */
const receiverStart = (code: string, end: number): number => {
  let i = end - 1
  while (i >= 0) {
    const c = code[i]!
    if (/[\w$.]/.test(c)) {
      i--
      continue
    }
    if (c === ']' || c === ')') {
      const open = c === ']' ? '[' : '('
      let depth = 0
      for (; i >= 0; i--) {
        if (code[i] === c) depth++
        else if (code[i] === open && --depth === 0) break
      }
      i--
      continue
    }
    if (/\s/.test(c)) {
      // `a\n  .b` keeps going; `a b` does not.
      let j = i
      while (j >= 0 && /\s/.test(code[j]!)) j--
      if (j >= 0 && code[j] === '.' && code[i + 1] !== '.') {
        i = j
        continue
      }
      if (code[i + 1] === '.' && j >= 0 && /[\w$\])]/.test(code[j]!)) {
        i = j
        continue
      }
    }
    break
  }
  return i + 1
}

const splitArgs = (text: string): string[] => {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const skipped = skipOpaque(text, i)
    if (skipped >= i) i = skipped
    else if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === ',' && depth === 0) {
      out.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  const last = text.slice(start).trim()
  if (last || out.length) out.push(last)
  return out
}

/**
 * The values a conditional expression may give, `a ? b : c` as `b` and `c`
 * (each split again); any other expression as itself.
 */
const branchesOf = (text: string): string[] => {
  let depth = 0
  let question = -1
  let nested = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const skipped = skipOpaque(text, i)
    if (skipped >= i) i = skipped
    else if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (depth > 0) continue
    else if (c === '?' && text[i + 1] !== '?' && text[i + 1] !== '.') {
      if (question < 0) question = i
      else nested++
    } else if (c === '?') i++
    else if (c === ':' && question >= 0) {
      if (nested) nested--
      else
        return [
          ...branchesOf(text.slice(question + 1, i).trim()),
          ...branchesOf(text.slice(i + 1).trim()),
        ]
    }
  }
  return [text]
}

const literal = (arg: string): string | undefined => {
  const match = /^(['"`])([^'"`$\\]*)\1$/.exec(arg)
  return match?.[2]
}

type Call = {
  start: number
  end: number
  receiver: string
  method: string
  args: string[]
  text: string
}

const classListCalls = (code: string): Call[] => {
  const calls: Call[] = []
  for (const match of code.matchAll(CLASS_LIST)) {
    const open = match.index + match[0].length - 1
    const close = closing(code, open)
    if (close < 0) continue
    const start = receiverStart(code, match.index)
    calls.push({
      start,
      end: close + 1,
      receiver: code.slice(start, match.index),
      method: match[1]!,
      args: splitArgs(code.slice(open + 1, close)),
      text: code.slice(start, close + 1),
    })
  }
  return calls
}

const MARKUP_CLASS = /\bclass\s*=\s*\\?["']([^"'$]*)/g
const CLASS_NAME_SET = /\.className\s*=\s*(['"`])([^'"`$]*)\1/g
const MARKUP_TAG = /<([a-z][a-z0-9-]*)[\s>/]/g
const CREATE_ELEMENT =
  /createElement(?:NS)?\s*\([^)]*?(['"`])([a-zA-Z][\w-]*)\1\s*\)/g
/** The element constructors a script can build with: `new Image()` is an img. */
const CONSTRUCTED: Record<string, string> = {
  Image: 'img',
  Audio: 'audio',
  Option: 'option',
}
const CONSTRUCTOR = /\bnew\s+(Image|Audio|Option)\s*\(/g

/** CSS animation a script writes: a stylesheet's or a style's, not an event name. */
const SCRIPT_ANIMATION =
  /@keyframes\b|\banimation(?:-name)?\s*:|\.animation(?:Name)?\s*=|setProperty\(\s*['"]animation/

const DOCUMENT_ALIAS =
  /\b([A-Za-z_$][\w$]*)\s*=\s*document\s*\.\s*(?:documentElement|body)\b/g

/** What the scripts change at runtime: state classes and dynamic attributes. */
export const readDynamic = (scripts: string[]): ScriptDynamic => {
  const dynamic: ScriptDynamic = {
    stateClasses: new Set(),
    documentClasses: new Set(),
    dynamicAttributes: new Set(),
    documentAttributes: new Set(),
    built: new Set(),
    placed: {
      fragments: [],
      anyClasses: new Set(),
      selectedClasses: new Map(),
      bareTags: new Set(),
    },
    animatesBuilt: false,
  }
  for (const code of scripts) {
    readPlaces(code, dynamic.placed)
    if (SCRIPT_ANIMATION.test(code)) dynamic.animatesBuilt = true
    const classes = (list: string) => {
      for (const name of list.split(/\s+/))
        if (name) dynamic.built.add(`.${name}`)
    }
    for (const match of code.matchAll(MARKUP_CLASS)) classes(match[1]!)
    for (const match of code.matchAll(CLASS_NAME_SET)) classes(match[2]!)
    for (const match of code.matchAll(MARKUP_TAG)) dynamic.built.add(match[1]!)
    for (const match of code.matchAll(CREATE_ELEMENT))
      dynamic.built.add(match[2]!.toLowerCase())
    for (const match of code.matchAll(CONSTRUCTOR))
      dynamic.built.add(CONSTRUCTED[match[1]!]!)
    const aliases = new Set(
      [...code.matchAll(DOCUMENT_ALIAS)].map((match) => match[1]!),
    )
    const isDocument = (receiver: string) => {
      const text = receiver.trim()
      return DOCUMENT_RECEIVER.test(text) || aliases.has(text)
    }
    for (const call of classListCalls(code)) {
      const documentLevel = isDocument(call.receiver)
      // A read writes nothing: a class only tested with `contains` stays a class.
      if (call.method === 'contains') continue
      const names = call.method === 'toggle' ? call.args.slice(0, 1) : call.args
      for (const arg of names) {
        const name = literal(arg)
        if (!name) continue
        dynamic.stateClasses.add(name)
        if (call.method === 'add' || call.method === 'toggle')
          dynamic.built.add(`.${name}`)
        if (documentLevel) dynamic.documentClasses.add(name)
      }
    }
    const attribute = (index: number, name: string) => {
      dynamic.dynamicAttributes.add(name)
      if (isDocument(code.slice(receiverStart(code, index), index)))
        dynamic.documentAttributes.add(name)
    }
    for (const match of code.matchAll(ATTRIBUTE_CALL))
      attribute(match.index, match[2]!)
    for (const match of code.matchAll(DATASET))
      attribute(match.index, `data-${match[1] ? kebab(match[1]) : match[3]}`)
    for (const match of code.matchAll(PROPERTY))
      attribute(match.index, match[1]!)
  }
  return dynamic
}

const PLACE_CALL =
  /\.(append|appendChild|prepend|insertBefore|replaceChildren|before|after|replaceWith|insertAdjacentHTML)\s*\(/g
const HTML_WRITE = /\.(inner|outer)HTML\s*\+?=(?!=)/g
const CONSTRUCTION =
  /^(?:document\s*\.\s*createElement(?:NS)?\s*\((?:[^,()]*,\s*)?(['"`])([\w-]+)\1\s*\)|new\s+(Image|Audio|Option)\s*\([^()]*\))$/
const QUERY_ALIAS =
  /(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*\(\s*([A-Za-z_$][\w$]*)[^()]*\)\s*=>\s*(?:\[\s*\.\.\.\s*|Array\s*\.\s*from\s*\(\s*)?[\w$.]*\.querySelector(?:All)?\(\s*\2\s*\)/g
const STRING = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/gs
const MARKUP = /<[a-zA-Z][\w-]*[\s>/]/
const ITERATION = 'forEach|map|flatMap|filter|find|some|every'

const escapeName = (name: string) => name.replace(/\$/g, '\\$')

/** Selectors joined into one list, or undefined when any is unknown or there are none. */
const join = (selectors: (string | undefined)[]): string | undefined =>
  selectors.length && selectors.every(Boolean)
    ? [...new Set(selectors)].join(', ')
    : undefined

/** An expression a name is bound to, and where it is. */
type Bound = { text: string; at: number }

/**
 * A binding of a name: the block or construct that scopes it (inner ones
 * start later), the range it is visible in, and the values it may hold.
 */
type Candidate = {
  scope: number
  start: number
  end: number
  values: (Bound | undefined)[]
}

/**
 * Where a script's names are bound, by scope. A name used at a place is bound
 * by the innermost declaration around it: a `const`, `let` or assignment in an
 * enclosing block, a loop over a query, a callback of an iteration over one,
 * or a parameter of a function, bound at its calls.
 */
class Scopes {
  /** Each `{…}` block, as the index of its braces. */
  private readonly blocks: [number, number][] = []
  private readonly code: string

  constructor(code: string) {
    this.code = code
    const open: number[] = []
    for (let i = 0; i < code.length; i++) {
      const c = code[i]!
      const skipped = skipOpaque(code, i)
      if (skipped >= i) i = skipped
      else if (c === '{') open.push(i)
      else if (c === '}') {
        const start = open.pop()
        if (start !== undefined) this.blocks.push([start, i])
      }
    }
  }

  /** The block around `at`: its braces, or the whole script. */
  private blockAround(at: number): [number, number] {
    let found: [number, number] = [-1, this.code.length]
    for (const block of this.blocks)
      if (block[0] < at && at < block[1] && block[0] > found[0]) found = block
    return found
  }

  /** The end of the statement or block that starts at `from`. */
  private bodyEnd(from: number): number {
    const start = from + (/^\s*/.exec(this.code.slice(from))?.[0].length ?? 0)
    if (this.code[start] === '{') {
      const end = closing(this.code, start)
      return end < 0 ? this.code.length : end
    }
    return expressionEnd(this.code, start)
  }

  /**
   * The expressions `name` may hold at `at`, from its innermost binding; an
   * undefined entry is one the import cannot follow.
   */
  bindingsAt(name: string, at: number): (Bound | undefined)[] {
    const candidates: Candidate[] = []
    const code = this.code
    const escaped = escapeName(name)
    for (const match of code.matchAll(
      new RegExp(`(?<![\\w$.])${escaped}\\s*=(?![=>])`, 'g'),
    )) {
      const from = match.index + match[0].length
      const [scope, end] = this.blockAround(match.index)
      const text = code.slice(from, expressionEnd(code, from)).trim()
      candidates.push({
        scope,
        start: match.index,
        end,
        values: [{ text, at: from }],
      })
    }
    for (const match of code.matchAll(
      new RegExp(
        `\\.\\s*(?:${ITERATION})\\s*\\(\\s*(?:async\\s+)?(?:\\(\\s*)?${escaped}\\s*(?:[,)]|=>)`,
        'g',
      ),
    )) {
      const open = code.indexOf('(', match.index)
      const end = closing(code, open)
      const receiver = code.slice(receiverStart(code, match.index), match.index)
      candidates.push({
        scope: match.index,
        start: match.index,
        end: end < 0 ? code.length : end,
        values: [{ text: receiver, at: match.index }],
      })
    }
    for (const match of code.matchAll(
      new RegExp(
        `for\\s*\\(\\s*(?:const|let|var)\\s+${escaped}\\s+of\\s+`,
        'g',
      ),
    )) {
      const open = code.indexOf('(', match.index)
      const close = closing(code, open)
      if (close < 0) continue
      const text = code.slice(match.index + match[0].length, close).trim()
      candidates.push({
        scope: match.index,
        start: match.index,
        end: this.bodyEnd(close + 1),
        values: [{ text, at: match.index }],
      })
    }
    for (const fn of this.functionsWith(name)) candidates.push(fn)
    const around = candidates.filter((c) => c.start <= at && at <= c.end)
    if (!around.length) return []
    // Every assignment in the innermost binding's block counts.
    const innermost = Math.max(...around.map((c) => c.scope))
    return around.filter((c) => c.scope === innermost).flatMap((c) => c.values)
  }

  /**
   * The selector argument of the innermost `if (name.matches(selector))`
   * whose body holds `at`, or undefined when there is none.
   */
  guardAt(name: string, at: number): Bound | undefined {
    const code = this.code
    let found: Bound | undefined
    let start = -1
    for (const match of code.matchAll(
      new RegExp(
        `\\bif\\s*\\(\\s*${escapeName(name)}\\s*\\.\\s*matches\\s*\\(([^()]*)\\)\\s*\\)`,
        'g',
      ),
    )) {
      const body = match.index + match[0].length
      if (at < body || at > this.bodyEnd(body) || match.index < start) continue
      start = match.index
      found = { text: match[1]!.trim(), at: match.index }
    }
    return found
  }

  /** Functions with `name` as a parameter: its body, and what each call passes. */
  private functionsWith(name: string): Candidate[] {
    const code = this.code
    const found: Candidate[] = []
    const DECLARATION =
      /(?:function\s*([A-Za-z_$][\w$]*)?\s*\(([^()]*)\)\s*\{|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\s*\(([^()]*)\)\s*\{|\(([^()]*)\)\s*=>|([A-Za-z_$][\w$]*)\s*=>))/g
    for (const match of code.matchAll(DECLARATION)) {
      const fn = match[1] ?? match[3]
      const params = (match[2] ?? match[4] ?? match[5] ?? match[6] ?? '')
        .split(',')
        .map((param) => param.split('=')[0]!.trim())
      const index = params.indexOf(name)
      if (index < 0) continue
      const after = match.index + match[0].length
      const end =
        code[after - 1] === '{' ? closing(code, after - 1) : this.bodyEnd(after)
      const values: (Bound | undefined)[] = []
      if (fn) {
        for (const call of code.matchAll(
          new RegExp(`(?<![\\w$.]|function\\s)${escapeName(fn)}\\s*\\(`, 'g'),
        )) {
          if (call.index >= match.index && call.index < after) continue
          const open = call.index + call[0].length - 1
          const close = closing(code, open)
          if (close < 0) {
            values.push(undefined)
            continue
          }
          const arg = splitArgs(code.slice(open + 1, close))[index]
          values.push(arg ? { text: arg, at: call.index } : undefined)
        }
        // `query.forEach(mount)` passes each element as the first argument.
        if (index === 0)
          for (const pass of code.matchAll(
            new RegExp(
              `\\.\\s*(?:${ITERATION})\\s*\\(\\s*${escapeName(fn)}\\s*\\)`,
              'g',
            ),
          ))
            values.push({
              text: code.slice(receiverStart(code, pass.index), pass.index),
              at: pass.index,
            })
      }
      found.push({
        scope: match.index,
        start: match.index,
        end: end < 0 ? code.length : end,
        values: values.length ? values : [undefined],
      })
    }
    return found
  }
}

/** The end of the expression that starts at `from`: the end of its statement or list item. */
const expressionEnd = (code: string, from: number): number => {
  let depth = 0
  for (let i = from; i < code.length; i++) {
    const c = code[i]!
    const skipped = skipOpaque(code, i)
    if (skipped >= i) i = skipped
    else if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return i
      depth--
    } else if (depth === 0 && (c === ';' || c === ',')) return i
    else if (depth === 0 && c === '\n') {
      const before = code.slice(from, i).trim()
      const next = /^\s*(\S)/.exec(code.slice(i))?.[1]
      if (
        before &&
        next &&
        !/[.?:+\-*/|&]/.test(next) &&
        !/[=+\-*/?:|&,(]$/.test(before)
      )
        return i
    }
  }
  return code.length
}

/**
 * The markup in an expression's strings, joined: a template's `${…}` becomes
 * the strings inside it, so markup either branch writes is there.
 */
const markupOf = (text: string): string =>
  [...text.matchAll(STRING)]
    .map((match) => {
      let body = match[2]!
      if (match[1] === '`')
        for (let at = body.indexOf('${'); at >= 0; at = body.indexOf('${')) {
          const end = closing(body, at + 1)
          const stop = end < 0 ? body.length - 1 : end
          body = `${body.slice(0, at)}${markupOf(body.slice(at + 2, stop)) || ' '}${body.slice(stop + 1)}`
        }
      return body.replace(/\\(.)/g, '$1')
    })
    .join('')

/** Methods that draw an element they are given, and never insert it, and a constructor. */
const DRAWS =
  /^(?:drawImage|texImage2D|texSubImage2D|createImageBitmap|createPattern|new)$/

/**
 * The name of the call whose argument list holds `at`, or ''. A constructor
 * call (`new THREE.CanvasTexture(c)`) reads as `new`: it makes an object of
 * what it is given, and puts nothing in the page.
 */
const calleeOf = (code: string, at: number): string => {
  let depth = 0
  for (let index = at; index >= 0; index--) {
    const char = code[index]
    if (char === ')') depth++
    else if (char === '(') {
      if (depth === 0) {
        const before = code.slice(0, index)
        if (/\bnew\s+[A-Za-z_$][\w$.]*\s*$/.test(before)) return 'new'
        return /([A-Za-z_$][\w$]*)\s*$/.exec(before)?.[1] ?? ''
      }
      depth--
    }
  }
  return ''
}

/**
 * Where a script puts the elements it builds: markup written through
 * `innerHTML`, `outerHTML` or `insertAdjacentHTML`, and elements it constructs
 * and inserts, nested elements inside their built parent. A container is
 * followed when the script selects it with `querySelector(All)`,
 * `getElementById` or an alias of them, directly or through what the name
 * holds where it is used: a variable bound to such selections, a loop or
 * iteration callback over them, or a function parameter given them at every
 * call site. Markup in any other string may go anywhere.
 */
function readPlaces(code: string, places: BuiltPlaces): void {
  const aliases = [...code.matchAll(QUERY_ALIAS)].map((match) => match[1]!)
  const bindings = (name: string): string[] => {
    const escaped = name.replace(/\$/g, '\\$')
    return [
      ...code.matchAll(new RegExp(`(?<![\\w$.])${escaped}\\s*=(?![=>])`, 'g')),
    ].map((match) => {
      const from = match.index + match[0].length
      return code.slice(from, expressionEnd(code, from)).trim()
    })
  }
  // A query on any root, or through an alias with a root argument, selects a
  // subset of what the selector matches in the document: placing a fragment in
  // every element the selector matches only keeps more rules.
  const query = new RegExp(
    `^(?:[\\w$.]*\\.\\s*querySelector(?:All)?${aliases.map((alias) => `|${alias.replace(/\$/g, '\\$')}`).join('')})\\s*\\(\\s*(['"\`])([^'"\`$]+)\\1\\s*(?:,[^()]*)?\\)$`,
  )
  const direct = (text: string, at: number): string | undefined => {
    const spread =
      /^(?:\[\s*\.\.\.([^]*)\]|Array\s*\.\s*from\s*\(([^]*)\))$/.exec(text)
    if (spread) return direct((spread[1] ?? spread[2]!).trim(), at)
    const found = query.exec(text)
    if (found) return found[2]
    const named =
      /^[\w$.]*\.\s*querySelector(?:All)?\s*\(\s*([A-Za-z_$][\w$]*)\s*\)$/.exec(
        text,
      )
    if (named) return stringOf(named[1]!, at)
    const id =
      /^document\s*\.\s*getElementById\s*\(\s*(['"`])([\w-]+)\1\s*\)$/.exec(
        text,
      )
    if (id) return `#${id[2]}`
    const root = DOCUMENT_RECEIVER.exec(text)
    if (root) return root[1] === 'body' ? 'body' : 'html'
    return undefined
  }
  const scopes = new Scopes(code)
  /** The string a name holds at `at`, when every value bound to it is a literal. */
  const stringOf = (name: string, at: number): string | undefined => {
    const text = name.trim()
    if (!/^[A-Za-z_$][\w$]*$/.test(text)) return literal(text)
    const values = scopes.bindingsAt(text, at)
    return join(values.map((value) => value && literal(value.text)))
  }
  /** The selector of what `receiver` holds at `at`, or undefined where the import cannot follow. */
  const selectorOf = (
    receiver: string,
    at: number,
    seen: ReadonlySet<string> = new Set(),
  ): string | undefined => {
    const text = receiver.trim()
    if (!/^[A-Za-z_$][\w$]*$/.test(text)) return direct(text, at)
    // Inside `if (name.matches(selector))` the name holds what the selector matches.
    const guard = scopes.guardAt(text, at)
    if (guard !== undefined) return stringOf(guard.text, guard.at)
    const key = `${text}@${at}`
    if (seen.has(key)) return undefined
    const next = new Set([...seen, key])
    return join(
      scopes
        .bindingsAt(text, at)
        .map((value) => value && selectorOf(value.text, value.at, next)),
    )
  }
  const built = new Map<
    string,
    { tags: Set<string>; inner: string[]; children: string[] }
  >()
  const constructed = (name: string) => {
    const known = built.get(name)
    if (known) return known
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) return undefined
    const tags = new Set<string>()
    for (const value of bindings(name))
      for (const branch of branchesOf(value)) {
        const match = CONSTRUCTION.exec(branch)
        if (match) tags.add(match[2]?.toLowerCase() ?? CONSTRUCTED[match[3]!]!)
      }
    if (!tags.size) return undefined
    const entry = { tags, inner: [] as string[], children: [] as string[] }
    built.set(name, entry)
    return entry
  }
  /**
   * Where something put in `receiver` at `at` lands. A parent reached through
   * `parentElement` or `parentNode` of an element puts it beside that element.
   */
  const target = (
    receiver: string,
    at: number,
    beside: boolean,
  ): Omit<Placed, 'html'> | undefined => {
    const text = receiver.trim()
    const values = /^[A-Za-z_$][\w$]*$/.test(text)
      ? scopes.bindingsAt(text, at)
      : [{ text, at }]
    const children = values.map((value) =>
      value
        ? /^([^]+?)\s*\.\s*parent(?:Element|Node)$/.exec(value.text.trim())
        : null,
    )
    if (beside || !values.length || !children.every(Boolean)) {
      const into = selectorOf(receiver, at)
      return into === undefined ? undefined : { into, beside }
    }
    const into = join(
      children.map((child, index) => selectorOf(child![1]!, values[index]!.at)),
    )
    return into === undefined ? undefined : { into, beside: true }
  }
  /**
   * The name a factory call returns: `make(…)` where `make` is a function
   * whose every `return` gives the same name.
   */
  const madeBy = (call: string): string | undefined => {
    const text = call.trim()
    const head = /^([A-Za-z_$][\w$]*)\s*\(/.exec(text)
    if (!head || closing(text, head[0].length - 1) !== text.length - 1)
      return undefined
    const fn = escapeName(head[1]!)
    const declared = new RegExp(
      `(?:function\\s+${fn}\\s*\\([^()]*\\)|(?:const|let|var)\\s+${fn}\\s*=\\s*(?:async\\s*)?(?:function\\s*\\([^()]*\\)|\\([^()]*\\)\\s*=>|[A-Za-z_$][\\w$]*\\s*=>))\\s*\\{`,
    ).exec(code)
    if (!declared) return undefined
    const open = declared.index + declared[0].length - 1
    const body = code.slice(open, closing(code, open))
    const names = new Set(
      [...body.matchAll(/\breturn\b\s*([^;\n}]*)/g)].map((ret) =>
        ret[1]!.trim(),
      ),
    )
    const [name] = names
    return names.size === 1 && name && /^[A-Za-z_$][\w$]*$/.test(name)
      ? name
      : undefined
  }
  const consumed: [number, number][] = []
  /** Where each constructed element goes; undefined where the import cannot follow. */
  const placements = new Map<string, (Omit<Placed, 'html'> | undefined)[]>()
  const markup = (
    receiver: string,
    from: number,
    to: number,
    beside: boolean,
  ) => {
    consumed.push([from, to])
    const html = markupOf(code.slice(from, to))
    if (!MARKUP.test(html)) return
    const into = constructed(receiver.trim())
    if (into && !beside) into.inner.push(html)
    else places.fragments.push({ html, ...target(receiver, from, beside) })
  }
  for (const match of code.matchAll(HTML_WRITE)) {
    const receiver = code.slice(receiverStart(code, match.index), match.index)
    const from = match.index + match[0].length
    markup(receiver, from, expressionEnd(code, from), match[1] === 'outer')
  }
  for (const match of code.matchAll(PLACE_CALL)) {
    const open = match.index + match[0].length - 1
    const close = closing(code, open)
    if (close < 0) continue
    const receiver = code.slice(receiverStart(code, match.index), match.index)
    const args = splitArgs(code.slice(open + 1, close))
    const beside = ['before', 'after', 'replaceWith'].includes(match[1]!)
    if (match[1] === 'insertAdjacentHTML') {
      const where = literal(args[0] ?? '')?.toLowerCase()
      markup(
        receiver,
        open + 1,
        close,
        where === 'beforebegin' || where === 'afterend',
      )
      continue
    }
    const parent = beside ? undefined : constructed(receiver.trim())
    for (const arg of match[1] === 'insertBefore' ? args.slice(0, 1) : args) {
      const name = madeBy(arg) ?? arg
      if (!constructed(name)) continue
      // An element put in one the script built goes where that one goes.
      if (parent) {
        parent.children.push(name)
        continue
      }
      placements.set(name, [
        ...(placements.get(name) ?? []),
        target(receiver, match.index, beside),
      ])
    }
  }
  const classesOf = (name: string) => {
    const classNames = new Set<string>()
    const escaped = name.replace(/\$/g, '\\$')
    for (const match of code.matchAll(
      new RegExp(
        `(?<![\\w$.])${escaped}\\s*\\.\\s*(?:className\\s*\\+?=|classList\\s*\\.\\s*(?:add|toggle|replace)\\s*\\(|setAttribute\\s*\\(\\s*['"]class['"]\\s*,)`,
        'g',
      ),
    )) {
      const from = match.index + match[0].length
      for (const string of code
        .slice(from, expressionEnd(code, from))
        .matchAll(STRING))
        for (const word of string[2]!.split(/\s+/))
          if (/^-?[_a-zA-Z][\w-]*$/.test(word)) classNames.add(word)
    }
    return classNames
  }
  /** A built element's markup, one per tag it may have, with what the script puts in it. */
  const htmlOf = (
    name: string,
    seen: ReadonlySet<string> = new Set(),
  ): string[] => {
    const entry = built.get(name)
    if (!entry || seen.has(name)) return []
    const next = new Set([...seen, name])
    const classNames = classesOf(name)
    const inner = [
      ...entry.inner,
      ...entry.children.flatMap((child) => htmlOf(child, next)),
    ].join('')
    return [...entry.tags].map(
      (tag) =>
        `<${tag}${classNames.size ? ` class="${[...classNames].join(' ')}"` : ''}>${inner}</${tag}>`,
    )
  }
  const nested = new Set([...built.values()].flatMap((entry) => entry.children))
  for (const [name, entry] of built) {
    if (!classesOf(name).size)
      for (const tag of entry.tags) places.bareTags.add(`<${tag}>`)
    const where = placements.get(name) ?? (nested.has(name) ? [] : [undefined])
    const anywhere = where.includes(undefined)
    for (const html of htmlOf(name)) {
      if (anywhere) places.fragments.push({ html })
      else for (const place of where) places.fragments.push({ html, ...place })
    }
  }
  // An element constructed where the import does not follow it may go
  // anywhere, with the classes the script writes on its name: one built inline
  // as a call's argument, or one whose name a function returns or passes on.
  // One only bound, given properties and kept, as a preloaded image is, never
  // reaches the page.
  const passedOn = (name: string, at: number) => {
    const escaped = name.replace(/\$/g, '\\$')
    return [
      ...code.matchAll(
        new RegExp(
          `\\breturn\\s+${escaped}\\b|[(,]\\s*${escaped}\\s*[,)]`,
          'g',
        ),
      ),
    ].some(
      (use) =>
        !DRAWS.test(calleeOf(code, use.index)) &&
        scopes
          .bindingsAt(name, use.index)
          .some(
            (value) =>
              !!value && value.at <= at && at <= value.at + value.text.length,
          ),
    )
  }
  for (const match of code.matchAll(
    new RegExp(`${CREATE_ELEMENT.source}|${CONSTRUCTOR.source}`, 'g'),
  )) {
    const name = /([A-Za-z_$][\w$]*)\s*=\s*$/.exec(
      code.slice(0, match.index).replace(/document\s*\.\s*$/, ''),
    )?.[1]
    if (name && (built.has(name) || !passedOn(name, match.index))) continue
    if (
      !name &&
      !/[(,]\s*(?:document\s*\.\s*)?$/.test(code.slice(0, match.index))
    )
      continue
    const tag = match[2]?.toLowerCase() ?? CONSTRUCTED[match[3]!]!
    const classNames = name ? classesOf(name) : new Set<string>()
    if (!classNames.size) places.bareTags.add(`<${tag}>`)
    places.fragments.push({
      html: `<${tag}${classNames.size ? ` class="${[...classNames].join(' ')}"` : ''}></${tag}>`,
    })
  }
  // A class written on an element the script did not build here may land on a built one.
  for (const match of code.matchAll(
    /(?:\.className\s*\+?=|\.classList\s*\.\s*(?:add|toggle|replace)\s*\(|setAttribute\s*\(\s*['"]class['"]\s*,)/g,
  )) {
    const receiver = code.slice(receiverStart(code, match.index), match.index)
    if (constructed(receiver.trim())) continue
    // On an element the script selects, the class lands only where that
    // selector can match.
    const selector = selectorOf(receiver, match.index)
    const from = match.index + match[0].length
    for (const string of code
      .slice(from, expressionEnd(code, from))
      .matchAll(STRING))
      for (const word of string[2]!.split(/\s+/)) {
        if (!/^-?[_a-zA-Z][\w-]*$/.test(word)) continue
        if (selector === undefined) places.anyClasses.add(word)
        else
          places.selectedClasses.set(
            word,
            new Set([...(places.selectedClasses.get(word) ?? []), selector]),
          )
      }
  }
  for (const found of literals(code)) {
    if (consumed.some(([from, to]) => found.start >= from && found.end <= to))
      continue
    const html = markupOf(code.slice(found.start - 1, found.end + 1))
    if (MARKUP.test(html)) places.fragments.push({ html })
  }
}

const lineOf = (code: string, index: number) =>
  code.slice(0, index).split('\n').length - 1

/**
 * Whether code that opens with a parenthesis at `start` would join the line
 * before it as a call: it opens a line, and that line does not end a statement.
 */
const continuesPrevious = (code: string, start: number) => {
  const before = code.slice(0, start)
  if (!/\n[ \t]*$/.test(before)) return false
  return !/(^|[;{}])\s*$/.test(before)
}

/**
 * Rewrite `classList` calls on state classes into data attributes. `firstLine`
 * is the source line of the script's first line, for the report.
 */
export const rewriteScript = (
  code: string,
  states: Set<string>,
  firstLine: number,
): RewriteResult => {
  // A class the script's own stylesheet text reads stays a class here: that
  // text is not read as selectors, so an attribute would leave it unstyled.
  const own = new Set(unplacedClassMentions(code, states).map((m) => m.name))
  // A state class in a selector string is its data attribute; the dot goes.
  let selectors = 0
  let pre = ''
  let at = 0
  const unrewritten: Unrewritten[] = []
  for (const place of classPlaces(code)) {
    if (!states.has(place.name) || own.has(place.name)) continue
    if (place.kind === 'markup')
      unrewritten.push({
        line: firstLine + lineOf(code, place.start),
        reason: `state class .${place.name} in markup the script builds; the stylesheet reads [data-${stateName(place.name)}]`,
      })
    if (place.kind !== 'selector') continue
    pre += `${code.slice(at, place.start - 1)}[data-${stateName(place.name)}]`
    at = place.end
    selectors++
  }
  code = pre + code.slice(at)

  const edits: { start: number; end: number; text: string }[] = []
  const list = (index: number, reason: string) =>
    unrewritten.push({ line: firstLine + lineOf(code, index), reason })

  // A `class="…"` a template fills with an expression has no constant value to
  // give a part: it keeps what it writes, so it is listed rather than left.
  for (const literal of literals(code)) {
    if (code[literal.start - 1] !== '`') continue
    for (const match of literal.masked.matchAll(MARKUP_CLASS_VALUE)) {
      const start = literal.start + match.index
      const written = code.slice(start, start + match[0].length)
      if (written.includes('${'))
        list(
          start,
          `class value ${written.replace(/^class\s*=\s*\\?/, '').replace(/\\(["'])$/, '$1')} has an expression in it; the import cannot give it a part, so it keeps these classes`,
        )
    }
  }

  for (const call of classListCalls(code)) {
    const names = call.method === 'toggle' ? call.args.slice(0, 1) : call.args
    const literals = names.map(literal)
    if (literals.some((name) => name === undefined)) {
      list(call.start, `class name is not a literal: ${call.text}`)
      continue
    }
    const inStates = literals.filter((name) => states.has(name!))
    if (inStates.length === 0) continue
    const styled = inStates.find((name) => own.has(name!))
    if (styled) {
      list(
        call.start,
        `stays a class: the script's own stylesheet reads .${styled}`,
      )
      continue
    }
    if (inStates.length !== literals.length) {
      list(call.start, `mixes state and plain classes: ${call.text}`)
      continue
    }
    const attr = (name: string) => `'data-${stateName(name)}'`
    const receiver = call.receiver
    const one = (name: string, force: string) =>
      `${receiver}.toggleAttribute(${attr(name)}, ${force})`
    let text: string
    if (call.method === 'contains')
      text = `${receiver}.hasAttribute(${attr(literals[0]!)})`
    else if (call.method === 'toggle') {
      const force = call.args[1]
      text = force
        ? one(literals[0]!, force)
        : `${receiver}.toggleAttribute(${attr(literals[0]!)})`
    } else {
      const force = call.method === 'remove' ? 'false' : 'true'
      const parts =
        call.method === 'replace'
          ? [one(literals[0]!, 'false'), one(literals[1]!, 'true')]
          : literals.map((name) => one(name!, force))
      if (parts.length > 1 && /[()]/.test(receiver)) {
        list(
          call.start,
          `receiver has a call and would run twice: ${call.text}`,
        )
        continue
      }
      text = parts.length > 1 ? `(${parts.join(', ')})` : parts[0]!
      if (text.startsWith('(') && continuesPrevious(code, call.start))
        text = `;${text}`
    }
    edits.push({ start: call.start, end: call.end, text })
  }

  // A className write of literal, non-state classes sets what it always did.
  let made: ReturnType<typeof madeElements> | undefined
  for (const match of code.matchAll(CLASS_NAME)) {
    const start = receiverStart(code, match.index)
    const from = match.index + match[0].length
    const stop = code.slice(from).search(/[;\n]/)
    const value = code.slice(from, stop < 0 ? code.length : from + stop)
    const strings = [...value.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)]
    const rest = value.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '')
    const chosen = rest.includes('?') ? rest.slice(rest.indexOf('?') + 1) : rest
    const computed =
      /[^\s:()]/.test(chosen) || strings.some((m) => m[2]!.includes('${'))
    const sets = strings.some((m) =>
      m[2]!.split(/\s+/).some((name) => states.has(name)),
    )
    const receiver = code.slice(start, match.index).trim()
    // One constant value on a plain name, as a statement of its own: the
    // states in it are set as attributes after the other classes.
    const only = /^\s*(['"])([^'"\\]*)\1\s*$/.exec(value)
    if (
      !computed &&
      sets &&
      only &&
      /^[A-Za-z_$][\w$]*$/.test(receiver) &&
      /(?:^|[;{}\n])\s*$/.test(code.slice(0, start)) &&
      !only[2]!.split(/\s+/).some((name) => own.has(name))
    ) {
      const names = only[2]!.split(/\s+/).filter(Boolean)
      const quote = only[1]!
      const kept = names.filter((name) => !states.has(name)).join(' ')
      const toggles = names
        .filter((name) => states.has(name))
        .map(
          (name) =>
            `${receiver}.toggleAttribute('data-${stateName(name)}', true)`,
        )
      // An element the script makes has no class to clear: its part's class
      // is given where it is made.
      if (
        !kept &&
        (made ??= madeElements(code, states)).some(
          (element) => element.name === receiver,
        )
      ) {
        edits.push({
          start,
          end: from + value.length,
          text: toggles.join('; '),
        })
        continue
      }
      edits.push({
        start: from,
        end: from + value.length,
        text: ` ${quote}${kept}${quote}${toggles.map((toggle) => `; ${toggle}`).join('')}`,
      })
      continue
    }
    if (computed || sets)
      list(start, `className write: ${code.slice(start, from)}${value}`)
  }

  let out = code
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  }
  unrewritten.sort((a, b) => a.line - b.line)
  return { code: out, rewritten: edits.length + selectors, unrewritten }
}

/**
 * Elements a selector string can name. A string like `orb.js` or `ring.glb`
 * parses as a selector too; it names a file, because no element is `orb`.
 */
const ELEMENTS = new Set(
  `a abbr address area article aside audio b blockquote body br button canvas
caption circle cite code col dd defs details dfn dialog div dl dt ellipse em
embed fieldset figcaption figure footer form g h1 h2 h3 h4 h5 h6 header hgroup
hr html i iframe img input ins kbd label legend li line lineargradient link main
mark menu meter nav noscript object ol optgroup option output p path pattern
picture polygon polyline pre progress q radialgradient rect s samp section
select slot small source span stop strong sub summary sup svg symbol table
tbody td template text textarea tfoot th thead time tr track u ul use var
video`.split(/\s+/),
)

type Literal = {
  start: number
  end: number
  text: string
  /** The text with a template's `${…}` blanked out. */
  masked: string
  context: string
}

/** Each string literal in the code, comments skipped, with the code before it. */
function literals(code: string): Literal[] {
  const found: Literal[] = []
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!
    if (c === '/' && code[i + 1] === '/') {
      const end = code.indexOf('\n', i)
      i = end < 0 ? code.length : end
    } else if (c === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2)
      i = end < 0 ? code.length : end + 1
    } else if (c === "'" || c === '"' || c === '`') {
      const end = skipString(code, i)
      const raw = code.slice(i + 1, end)
      found.push({
        start: i + 1,
        end,
        text: raw,
        // A template's expressions are code: blanked, so offsets still hold.
        masked: c === '`' ? maskExpressions(raw) : raw,
        // The statement so far: from its start to the literal.
        context: code.slice(
          Math.max(
            ...[';', '{', '}', '\n'].map((c) => code.lastIndexOf(c, i - 1)),
          ) + 1,
          i,
        ),
      })
      i = end
    }
  }
  return found
}

/** A statement that sets or tests classes: each string in it is a class list. */
const CLASS_STATEMENT =
  /\.className\s*\+?=|setAttribute\s*\(\s*['"]class['"]|\.classList\s*\.\s*(?:add|remove|toggle|contains|replace)\s*\(/
/**
 * Whether a literal with this statement before it is a class value: the
 * value a `className` assignment gives, or an argument of a class list call
 * still open at the literal. A string after a call that has closed
 * (`el.dataset.front = p.classList.contains('ios') ? 'ios' : 'and'`) is data.
 */
function inClassStatement(context: string): boolean {
  const matches = [...context.matchAll(new RegExp(CLASS_STATEMENT, 'g'))]
  const last = matches.at(-1)
  if (!last) return false
  if (!last[0].endsWith('(')) return true
  let depth = 1
  for (const c of context.slice(last.index + last[0].length))
    if (c === '(') depth++
    else if (c === ')' && --depth === 0) return false
  return true
}
const MARKUP_CLASS_VALUE = /\bclass\s*=\s*(\\?["'])(.*?)\1/g
const SELECTOR_CLASS = /\.(-?[_a-zA-Z][\w-]*)/g

/** A template tagged as shader source, `/* glsl *\/` or `glsl`: not CSS. */
const SHADER = /(?:\/\*\s*(?:glsl|wgsl)\s*\*\/|\b(?:glsl|wgsl))\s*$/

/** A literal that is a CSS selector naming at least one class. */
function isSelector(text: string): boolean {
  const plain = text.replace(/\$\{[^}]*\}/g, 'x')
  if (!/\.[_a-zA-Z-]/.test(plain) || /[/\s]{2}|^\s|\s$/.test(plain))
    return false
  if (/\/(?![^[]*\])/.test(plain)) return false
  try {
    const list = parseSelectorList(plain)
    return list.every((complex) =>
      complex.compounds.every((compound) =>
        compound.simples.every(
          (simple) => simple.kind !== 'type' || ELEMENTS.has(simple.name),
        ),
      ),
    )
  } catch {
    return false
  }
}

/** `${…}` in a template's text as spaces, nested braces included. */
function maskExpressions(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$' && text[i + 1] === '{') {
      const end = closing(text, i + 1)
      const stop = end < 0 ? text.length - 1 : end
      out += ' '.repeat(stop - i + 1)
      i = stop
    } else out += text[i]
  }
  return out
}

type Place = {
  start: number
  end: number
  name: string
  /**
   * A class list statement, a `class=` value in markup, a `.name` in a
   * selector, or the one name a `classList.contains(…)` call tests.
   */
  kind: 'list' | 'markup' | 'selector' | 'test'
  /** For a test, the span of `classList.contains('name')`, without its dot. */
  call?: { start: number; end: number }
}

/** A selection: a selector names the class, or `classList.contains` tests it. */
const selects = (place: Place) =>
  place.kind === 'selector' || place.kind === 'test'

/** A `classList.contains(` call open at the end of a literal's context. */
const CONTAINS_CALL = /\.(classList\s*\.\s*contains\s*\(\s*)$/

/** Where in the code each class name is read or written. */
function classPlaces(code: string): Place[] {
  const places: Place[] = []
  const tokens = (text: string, offset: number, kind: Place['kind']) => {
    for (const match of text.matchAll(/[^\s]+/g))
      if (!/[${}]/.test(match[0]))
        places.push({
          start: offset + match.index,
          end: offset + match.index + match[0].length,
          name: match[0],
          kind,
        })
  }
  for (const literal of literals(code)) {
    // `el.classList.contains('name')` asks what `el.matches('.name')` asks.
    const contains = CONTAINS_CALL.exec(literal.context)
    const close = /^\s*\)/.exec(code.slice(literal.end + 1))
    if (contains && close && /^[\w-]+$/.test(literal.text)) {
      places.push({
        start: literal.start,
        end: literal.end,
        name: literal.text,
        kind: 'test',
        call: {
          start: literal.start - 1 - contains[1]!.length,
          end: literal.end + 1 + close[0].length,
        },
      })
      continue
    }
    if (inClassStatement(literal.context)) {
      tokens(literal.text, literal.start, 'list')
      continue
    }
    if (/\bclass\s*=/.test(literal.text)) {
      for (const match of literal.text.matchAll(MARKUP_CLASS_VALUE))
        tokens(
          match[2]!,
          literal.start +
            match.index +
            match[0].indexOf(match[2]!, match[1]!.length),
          'markup',
        )
      continue
    }
    if (!isSelector(literal.text)) continue
    for (const match of literal.masked.matchAll(SELECTOR_CLASS)) {
      // An attribute's quoted value is not a class.
      const before = literal.masked.slice(0, match.index)
      if (
        (before.match(/\[/g)?.length ?? 0) > (before.match(/\]/g)?.length ?? 0)
      )
        continue
      places.push({
        start: literal.start + match.index + 1,
        end: literal.start + match.index + match[0].length,
        name: match[1]!,
        kind: 'selector',
      })
    }
  }
  return places
}

/** One script's code, or each of a page's scripts. */
type Scripts = string | readonly string[]

/**
 * Where the scripts read or write the page's classes. Each script is read on
 * its own, and the names it styles itself (see {@link scriptOwnClasses}) are
 * its own, not the page's.
 */
function pageClassPlaces(code: Scripts): Place[] {
  return (typeof code === 'string' ? [code] : code).flatMap((text) => {
    const own = scriptOwnClasses(text)
    return classPlaces(text).filter((place) => !own.has(place.name))
  })
}

/**
 * The class names a script reads or writes: in a selector string, in class
 * markup it builds, or as a `className` it sets. Prose and comments name none.
 */
export const scriptClassReferences = (code: Scripts): Set<string> =>
  new Set(pageClassPlaces(code).map((place) => place.name))

/** The class names a script sets, lists or tests through `className` or `classList`. */
export const scriptListedClasses = (code: Scripts): Set<string> =>
  new Set(
    pageClassPlaces(code)
      .filter((place) => place.kind === 'list')
      .map((place) => place.name),
  )

/**
 * The class names a script styles itself: it writes them (a class list
 * statement, or markup it builds) and names them in text that is no selector
 * the import reads, such as a stylesheet it injects. They are the script's
 * own, whatever the markup calls its elements.
 */
export function scriptOwnClasses(code: string): Set<string> {
  const written = new Set(
    classPlaces(code)
      .filter((place) => !selects(place))
      .map((place) => place.name),
  )
  return new Set(
    unplacedClassMentions(code, written).map((mention) => mention.name),
  )
}

/**
 * The class names a script reads only through selectors: it never sets them,
 * lists them or writes them into markup it builds.
 */
export function scriptSelectorClasses(code: Scripts): Set<string> {
  const selected = new Set<string>()
  const other = new Set<string>()
  for (const place of pageClassPlaces(code))
    (selects(place) ? selected : other).add(place.name)
  for (const name of other) selected.delete(name)
  return selected
}

/**
 * Each selector's `.name` for a hook in `hooks` rewritten as the attribute the
 * markup carries instead, `[data-hook~=name]`. A name the script styles
 * itself is its own and stays. Everything else is left byte for byte.
 */
export function hookScriptClasses(
  code: string,
  hooks: ReadonlySet<string>,
  own = scriptOwnClasses(code),
): string {
  let out = ''
  let at = 0
  for (const place of classPlaces(code)) {
    if (!selects(place) || !hooks.has(place.name) || own.has(place.name))
      continue
    if (place.call) {
      out += `${code.slice(at, place.call.start)}matches('[data-hook~=${place.name}]')`
      at = place.call.end
      continue
    }
    out += `${code.slice(at, place.start - 1)}[data-hook~=${place.name}]`
    at = place.end
  }
  return out + code.slice(at)
}

/**
 * Each class reference renamed in place; `rename` returns undefined to keep a
 * name. Everything else in the script is left byte for byte.
 */
export function renameScriptClasses(
  code: string,
  rename: (name: string) => string | undefined,
): string {
  let out = ''
  let at = 0
  for (const place of classPlaces(code)) {
    const name = rename(place.name)
    if (name === undefined) continue
    out += code.slice(at, place.start) + name
    at = place.end
  }
  return out + code.slice(at)
}

/** A statement that sets an element's whole class: `.className = …`, `setAttribute('class', …)`. */
const WHOLE_CLASS = /\.className\s*=(?!=)|setAttribute\s*\(\s*['"]class['"]\s*,/

type ClassValue = {
  /** The value's span in the code, inside its literal. */
  start: number
  end: number
  /** The value, its spaces collapsed. */
  value: string
  /** The quote of the literal holding it. */
  quote: string
  /** A `class="…"` attribute in markup, not a `className` value. */
  attribute?: boolean
  /** An element the script makes (`start`–`end`), given the class around it. */
  made?: boolean
  /**
   * A tag that has no class: `value` is `<tag>`, and the class is written
   * after the tag name (`start`). `unsure` when the tag is not whole in its
   * literal, or an expression may write its attributes: nothing is written.
   */
  tag?: 'whole' | 'unsure'
}

/** A markup tag in a literal; its attributes run to the `>` that ends it. */
const LITERAL_TAG = /<([a-zA-Z][\w-]*)(?=[\s/>]|$)([^<>]*)(>?)/g

/** Whether an expression in a tag's attributes may write a `class`. */
function writesClass(attrs: string): boolean {
  for (let i = 0; i < attrs.length; i++) {
    if (attrs[i] !== '$' || attrs[i + 1] !== '{') continue
    const end = closing(attrs, i + 1)
    if (end < 0 || /\bclass\b/.test(attrs.slice(i + 2, end))) return true
    i = end
  }
  return false
}

/** Each tag in a literal's markup that has no class attribute. */
function unclassedTags(literal: Literal, quote: string): ClassValue[] {
  const found: ClassValue[] = []
  for (const match of literal.masked.matchAll(LITERAL_TAG)) {
    const tag = match[1]!.toLowerCase()
    if (!ELEMENTS.has(tag) && !tag.includes('-')) continue
    const attrs = match[2]!
    if (/\bclass\s*=/.test(attrs)) continue
    const at = literal.start + match.index + 1 + match[1]!.length
    const raw = literal.text.slice(
      match.index + 1 + match[1]!.length,
      match.index + match[0].length,
    )
    found.push({
      start: at,
      end: at,
      value: `<${tag}>`,
      quote,
      tag: match[3] && !writesClass(raw) ? 'whole' : 'unsure',
    })
  }
  return found
}

/**
 * Each whole class value a script writes as a constant: `class="…"` in markup
 * it builds, or a literal it sets as `className` or the `class` attribute. A
 * value with `${…}` in it is not constant, and `classList` calls set single
 * names, never a whole value.
 */
function classValues(code: string, offset = 0): ClassValue[] {
  const found: ClassValue[] = []
  const push = (start: number, raw: string, quote: string) => {
    if (/[${}]/.test(raw) || !raw.trim()) return
    found.push({
      start: offset + start,
      end: offset + start + raw.length,
      value: raw.trim().replace(/\s+/g, ' '),
      quote,
    })
  }
  for (const literal of literals(code)) {
    const quote = code[literal.start - 1]!
    if (WHOLE_CLASS.test(literal.context)) {
      push(literal.start, literal.text, quote)
      continue
    }
    // A template's own text is read with its expressions blanked; the
    // strings inside an expression are read on their own.
    found.push(
      ...unclassedTags(literal, quote).map((place) => ({
        ...place,
        start: place.start + offset,
        end: place.end + offset,
      })),
    )
    for (const match of literal.masked.matchAll(MARKUP_CLASS_VALUE)) {
      const start =
        literal.start +
        match.index +
        match[0].length -
        match[1]!.length -
        match[2]!.length
      push(start, code.slice(start, start + match[2]!.length), quote)
      const last = found.at(-1)
      if (last?.start === offset + start) last.attribute = true
    }
    if (quote !== '`') continue
    for (let i = 0; i < literal.text.length; i++) {
      if (literal.text[i] !== '$' || literal.text[i + 1] !== '{') continue
      const end = closing(literal.text, i + 1)
      if (end < 0) break
      found.push(
        ...classValues(
          literal.text.slice(i + 2, end),
          offset + literal.start + i + 2,
        ),
      )
      i = end
    }
  }
  return found.sort((a, b) => a.start - b.start)
}

/** The class writes a script makes on a name, and whether each is a constant. */
function classWrites(code: string, name: string) {
  const names = new Set<string>()
  let readable = true
  let whole = 0
  const escaped = name.replace(/\$/g, '\\$')
  for (const match of code.matchAll(
    new RegExp(
      `(?<![\\w$.])${escaped}\\s*\\.\\s*(?:(className\\s*\\+?=(?!=))|classList\\s*\\.\\s*(add|toggle|replace)\\s*\\(|(setAttribute\\s*\\(\\s*['"]class['"]\\s*,))`,
      'g',
    ),
  )) {
    const from = match.index + match[0].length
    const text = code.slice(from, expressionEnd(code, from))
    for (const string of text.matchAll(STRING))
      for (const word of string[2]!.split(/\s+/))
        if (/^-?[_a-zA-Z][\w-]*$/.test(word)) names.add(word)
    const rest = text.replace(STRING, '')
    if (match[1] || match[3]) {
      whole++
      if (!/^[\s)]*$/.test(rest) || text.includes('${')) readable = false
    } else if (match[2] === 'toggle') {
      if (!/^\s*(['"])[^'"]*\1/.test(text)) readable = false
    } else if (!/^[\s,)]*$/.test(rest)) readable = false
  }
  return { names, readable, whole }
}

/**
 * Each element a script makes (`document.createElement('img')`, `new
 * Image()`) that it gives no class but state classes, which are set as
 * attributes: it is the part of its tag, given the class where it is made.
 * One bound to a name is followed by that name; one made as a call's
 * argument has no name to give it a class by. `name` is its binding.
 */
function madeElements(code: string, states: ReadonlySet<string>) {
  const found: { start: number; end: number; tag: string; name?: string }[] = []
  for (const match of code.matchAll(
    new RegExp(
      `(?:document\\s*\\.\\s*)?${CREATE_ELEMENT.source}|${CONSTRUCTOR.source}`,
      'g',
    ),
  )) {
    const end = match[3]
      ? closing(code, match.index + match[0].length - 1) + 1
      : match.index + match[0].length
    if (!end) continue
    const before = code.slice(0, match.index)
    const name = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*$/.exec(before)?.[1]
    if (!name && !/[(,]\s*$/.test(before)) continue
    if (name) {
      const writes = classWrites(code, name)
      if (
        !writes.readable ||
        writes.whole > 1 ||
        [...writes.names].some((word) => !states.has(word))
      )
        continue
    }
    found.push({
      start: match.index,
      end,
      tag: match[2]?.toLowerCase() ?? CONSTRUCTED[match[3]!]!,
      name,
    })
  }
  return found
}

/** The `<tag>` keys of the elements a script makes that take their tag's part. */
export const madeTags = (
  code: string,
  states: ReadonlySet<string>,
): Set<string> =>
  new Set(madeElements(code, states).map((made) => `<${made.tag}>`))

/** The whole class values a script writes as constants (see {@link classValues}). */
export const builtClassValues = (code: string): Set<string> =>
  new Set(
    classValues(code)
      .filter((place) => place.tag !== 'unsure')
      .map((place) => place.value),
  )

/** The `<tag>` keys of tags a script writes that the import cannot give a class. */
export const unsureBuiltTags = (code: string): Set<string> =>
  new Set(
    classValues(code)
      .filter((place) => place.tag === 'unsure')
      .map((place) => place.value),
  )

/** The class names a script selects, wherever else it names them. */
export const scriptSelectedClasses = (code: Scripts): Set<string> =>
  new Set(
    pageClassPlaces(code)
      .filter(selects)
      .map((place) => place.name),
  )

/**
 * Reads the classes the server publishes for the parts a script builds
 * (`<BuiltParts>` in `@toned/react`), once, when first asked.
 */
const BUILT_READER =
  "const tonedBuilt = ((map) => (name) => (map ??= Object.assign({}, ...Array.from(document.querySelectorAll('script[data-toned-built]'), (s) => JSON.parse(s.textContent))))[name] ?? '')();\n"

/**
 * Each whole class value in `parts` written as the class its part compiles
 * to, read from the page at runtime: `'<span class="fill">'` becomes
 * `'<span class="' + tonedBuilt('fill') + '">'`. `parts` gives the names of
 * the value to keep beside it (a class some rule still reads), or ''; a name
 * the script styles itself is kept as well. The
 * reader is declared once, at the top, when anything is rewritten.
 */
export function writeBuiltClasses(
  code: string,
  parts: ReadonlyMap<string, string | { kept: string; hooks: string }>,
): string {
  let out = ''
  let at = 0
  // A name the script styles itself stays in its write: its own rules and
  // selectors still read it there.
  const own = scriptOwnClasses(code)
  const made: ClassValue[] = madeElements(code, new Set())
    .filter((element) => parts.has(`<${element.tag}>`))
    .map((element) => ({
      start: element.start,
      end: element.end,
      value: `<${element.tag}>`,
      quote: '',
      made: true,
    }))
  for (const place of [...classValues(code), ...made].sort(
    (a, b) => a.start - b.start,
  )) {
    if (place.made) {
      const read = `tonedBuilt('${place.value}')`
      out += `${code.slice(at, place.start)}Object.assign(${code.slice(place.start, place.end)}, { className: ${read} })`
      at = place.end
      continue
    }
    const part = parts.get(place.value)
    if (part === undefined || place.tag === 'unsure') continue
    const given = typeof part === 'string' ? { kept: part, hooks: '' } : part
    const hooks = given.hooks
    const kept = place.value
      .split(' ')
      .filter(
        (name) =>
          name && (given.kept.split(' ').includes(name) || own.has(name)),
      )
      .join(' ')
    const read = `tonedBuilt(${JSON.stringify(place.value).replace(/^"|"$/g, "'")})`
    const attribute = place.quote === '"' ? "'" : '"'
    const value = place.tag
      ? place.quote === '`'
        ? ` class=${attribute}\${${read}}${attribute}`
        : ` class=${attribute}${place.quote} + ${read} + ${place.quote}${attribute}`
      : place.quote === '`'
        ? `${kept ? `${kept} ` : ''}\${${read}}`
        : `${kept ? `${kept} ` : ''}${place.quote} + ${read} + ${place.quote}`
    out += code.slice(at, place.start) + value
    at = place.end
    // A name a script selects goes on as the hook it selects instead.
    if (hooks && place.attribute) {
      const close = code[at] === '\\' ? 2 : 1
      const quote = code.slice(at, at + close)
      out += `${quote} data-hook=${quote}${hooks}`
    }
  }
  if (!at) return code
  return BUILT_READER + out + code.slice(at)
}

/**
 * Where a script names one of `names` as `.name` in text the import does not
 * read as a selector, such as a stylesheet it builds: a rename would miss it.
 * Lines count from 0, like {@link rewriteScript}'s.
 */
export function unplacedClassMentions(
  code: string,
  names: ReadonlySet<string>,
): { line: number; name: string }[] {
  const found: { line: number; name: string }[] = []
  for (const literal of literals(code)) {
    if (
      inClassStatement(literal.context) ||
      SHADER.test(literal.context) ||
      /\bclass\s*=/.test(literal.text) ||
      isSelector(literal.text)
    )
      continue
    for (const match of literal.masked.matchAll(SELECTOR_CLASS))
      if (names.has(match[1]!))
        found.push({
          line: lineOf(code, literal.start + match.index),
          name: match[1]!,
        })
  }
  return found
}

const RELATIVE_IMPORT =
  /(?:\b(?:import|export)\s*(?:[\w$*{},\s]+?\s*from\s*)?|\bimport\s*\(\s*)(['"])(\.\.?\/[^'"]+)\1/g

const SERVED_IMPORT = /\bimport\s*\(\s*(['"])(\/[^/'"][^'"]*)\1\s*\)/g

/** The served files an inline script imports at runtime: `import('/path.js')`. */
export const servedImports = (code: string): string[] => [
  ...new Set([...code.matchAll(SERVED_IMPORT)].map((match) => match[2]!)),
]

/**
 * An inline script's `import('/path.js')` loaded a file the site serves. Inside
 * a bundled module the bundler would resolve it instead, so it stays a runtime
 * load of the same URL.
 */
export const servedImportsAtRuntime = (code: string): string =>
  code.replace(
    SERVED_IMPORT,
    (_, quote: string, path: string) =>
      `import(/* @vite-ignore */ new URL(${quote}${path}${quote}, location.href).href)`,
  )

/** The relative module specifiers a script imports, statically or dynamically. */
export const relativeImports = (code: string): string[] => [
  ...new Set([...code.matchAll(RELATIVE_IMPORT)].map((match) => match[2]!)),
]
