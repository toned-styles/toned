/**
 * Inline scripts: what they change at runtime, and their rewrite.
 *
 * A class that a script adds, removes or toggles is a state. In toned a state
 * is a data attribute, so `classList` calls on a state class become
 * `toggleAttribute('data-<state>', …)`. Everything else is left byte for
 * byte. A call that cannot be rewritten safely is listed with its reason.
 */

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
    if (c === "'" || c === '"' || c === '`') {
      i = skipString(code, i)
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
    if (c === "'" || c === '"' || c === '`') i = skipString(text, i)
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
  }
  for (const code of scripts) {
    const classes = (list: string) => {
      for (const name of list.split(/\s+/))
        if (name) dynamic.built.add(`.${name}`)
    }
    for (const match of code.matchAll(MARKUP_CLASS)) classes(match[1]!)
    for (const match of code.matchAll(CLASS_NAME_SET)) classes(match[2]!)
    for (const match of code.matchAll(MARKUP_TAG)) dynamic.built.add(match[1]!)
    for (const match of code.matchAll(CREATE_ELEMENT))
      dynamic.built.add(match[2]!.toLowerCase())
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

const lineOf = (code: string, index: number) =>
  code.slice(0, index).split('\n').length - 1

/**
 * Rewrite `classList` calls on state classes into data attributes. `firstLine`
 * is the source line of the script's first line, for the report.
 */
export const rewriteScript = (
  code: string,
  states: Set<string>,
  firstLine: number,
): RewriteResult => {
  const unrewritten: Unrewritten[] = []
  const edits: { start: number; end: number; text: string }[] = []
  const list = (index: number, reason: string) =>
    unrewritten.push({ line: firstLine + lineOf(code, index), reason })

  for (const call of classListCalls(code)) {
    const names = call.method === 'toggle' ? call.args.slice(0, 1) : call.args
    const literals = names.map(literal)
    if (literals.some((name) => name === undefined)) {
      list(call.start, `class name is not a literal: ${call.text}`)
      continue
    }
    const inStates = literals.filter((name) => states.has(name!))
    if (inStates.length === 0) continue
    if (inStates.length !== literals.length) {
      list(call.start, `mixes state and plain classes: ${call.text}`)
      continue
    }
    const attr = (name: string) => `'data-${name}'`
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
    }
    edits.push({ start: call.start, end: call.end, text })
  }

  for (const match of code.matchAll(CLASS_NAME)) {
    const start = receiverStart(code, match.index)
    list(
      start,
      `className write: ${code.slice(start, match.index + match[0].length)}`,
    )
  }

  let out = code
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  }
  unrewritten.sort((a, b) => a.line - b.line)
  return { code: out, rewritten: edits.length, unrewritten }
}
