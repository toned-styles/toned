/**
 * Selectors, read for their toned form.
 *
 * A complex selector splits into what the markup decides statically (classes,
 * tags, ids, attributes the page never changes) and what toned expresses as a
 * condition: pseudo-classes and state classes on the subject become states,
 * a state on an ancestor becomes a parent condition (`'@within nav:scrolled'`),
 * a document class such as `.js` becomes a document context (`'@within js'`).
 * Sibling combinators and a `:not()` of static markup are the markup's to
 * decide, like a descendant. `:has()` is a state named after what it holds.
 * What has no toned form (a sibling in a state, a complex `:not` of a state)
 * is structural, with the reason.
 *
 * @module import/selector
 */
import { splitList } from './css.ts'

export type SimpleKind =
  | 'type'
  | 'universal'
  | 'class'
  | 'id'
  | 'attribute'
  | 'pseudo-class'
  | 'pseudo-element'
  | 'nesting'

export interface Simple {
  kind: SimpleKind
  /** As written, e.g. `.on`, `:nth-child(2)`, `[aria-current="true"]`. */
  text: string
  /** Name without its sigil: `on`, `nth-child`, `aria-current`. */
  name: string
  /** A functional pseudo's argument, or an attribute's operator and value. */
  arg?: string
}

export interface Compound {
  /** The combinator joining this compound to the previous one. */
  combinator: ' ' | '>' | '+' | '~' | null
  simples: Simple[]
}

export interface ComplexSelector {
  text: string
  compounds: Compound[]
}

const LEGACY_ELEMENTS = new Set([
  'before',
  'after',
  'first-line',
  'first-letter',
])

export function parseSelectorList(text: string): ComplexSelector[] {
  return splitList(text).map(parseComplex)
}

const LIST_PSEUDOS = new Set(['is', 'where', 'matches'])

const compoundText = (simples: readonly Simple[]) =>
  simples.map((simple) => simple.text).join('')

/**
 * A selector whose compound holds `:is(…)` or `:where(…)` of a list, as one
 * selector per branch (every list, outermost first, multiplied out). A
 * branch with a combinator sits in place only when the pseudo-class is its
 * compound's first simple, followed at most by a pseudo-element; a branch
 * with a type or `*` only when nothing precedes it. Otherwise the selector
 * stays whole. Branch specificity differs from the `:is()` form's (which
 * takes the highest), so a caller ranks every branch by the original's.
 */
export function expandIs(selector: ComplexSelector): ComplexSelector[] {
  const { compounds } = selector
  for (const [at, compound] of compounds.entries()) {
    const index = compound.simples.findIndex(
      (simple) =>
        simple.kind === 'pseudo-class' &&
        LIST_PSEUDOS.has(simple.name) &&
        simple.arg !== undefined,
    )
    if (index < 0) continue
    const before = compound.simples.slice(0, index)
    const after = compound.simples.slice(index + 1)
    const leads =
      !before.length &&
      after.every((simple) => simple.kind === 'pseudo-element')
    const head = compounds
      .slice(0, at)
      .map(
        (c, i) =>
          (i ? (c.combinator === ' ' ? ' ' : ` ${c.combinator} `) : '') +
          compoundText(c.simples),
      )
      .join('')
    const join =
      at === 0
        ? ''
        : compound.combinator === ' '
          ? ' '
          : ` ${compound.combinator} `
    const tail = compounds
      .slice(at + 1)
      .map(
        (c) =>
          (c.combinator === ' ' ? ' ' : ` ${c.combinator} `) +
          compoundText(c.simples),
      )
      .join('')
    const expanded: ComplexSelector[] = []
    for (const branch of parseSelectorList(compound.simples[index]!.arg!)) {
      const first = branch.compounds[0]?.simples[0]
      if (branch.compounds.length !== 1 && !leads) return [selector]
      if (
        before.length &&
        (first?.kind === 'type' || first?.kind === 'universal')
      )
        return [selector]
      const text =
        head +
        join +
        compoundText(before) +
        branch.text.trim() +
        compoundText(after) +
        tail
      expanded.push(...expandIs(parseComplex(text)))
    }
    return expanded
  }
  return [selector]
}

function parseComplex(text: string): ComplexSelector {
  const compounds: Compound[] = []
  let current: Compound = { combinator: null, simples: [] }
  let pending: Compound['combinator'] = null
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (/\s/.test(c) || c === '>' || c === '+' || c === '~') {
      let combinator: Compound['combinator'] = ' '
      while (i < text.length && /[\s>+~]/.test(text[i]!)) {
        if (text[i] !== ' ' && !/\s/.test(text[i]!))
          combinator = text[i] as '>' | '+' | '~'
        i++
      }
      pending = combinator
      continue
    }
    if (pending !== null && current.simples.length) {
      compounds.push(current)
      current = { combinator: pending, simples: [] }
    }
    pending = null
    const simple = readSimple(text, i)
    current.simples.push(simple.simple)
    i = simple.end
  }
  if (current.simples.length) compounds.push(current)
  return { text: text.trim(), compounds }
}

const IDENT = /^-?[_a-zA-Z -￿\\][-\w -￿\\]*/

function readSimple(text: string, at: number): { simple: Simple; end: number } {
  const rest = text.slice(at)
  const c = rest[0]!
  if (c === '*')
    return { simple: { kind: 'universal', text: '*', name: '*' }, end: at + 1 }
  if (c === '&')
    return { simple: { kind: 'nesting', text: '&', name: '&' }, end: at + 1 }
  if (c === '.' || c === '#') {
    const name = IDENT.exec(rest.slice(1))?.[0] ?? ''
    return {
      simple: {
        kind: c === '.' ? 'class' : 'id',
        text: c + name,
        name: unescape(name),
      },
      end: at + 1 + name.length,
    }
  }
  if (c === '[') {
    const end = closing(text, at, '[', ']')
    const inner = text.slice(at + 1, end).trim()
    const match =
      /^((?:[-\w*]*\|(?!=))?[-\w]+)\s*(?:([~|^$*]?=)\s*(.*))?$/.exec(inner)
    return {
      simple: {
        kind: 'attribute',
        text: text.slice(at, end + 1),
        name: match?.[1] ?? inner,
        ...(match?.[2]
          ? { arg: `${match[2]}${unquote(match[3]!.replace(/\s+[is]$/, ''))}` }
          : {}),
      },
      end: end + 1,
    }
  }
  if (c === ':') {
    const element = rest[1] === ':'
    const offset = element ? 2 : 1
    const name = IDENT.exec(rest.slice(offset))?.[0] ?? ''
    let end = at + offset + name.length
    let arg: string | undefined
    if (text[end] === '(') {
      const close = closing(text, end, '(', ')')
      arg = text.slice(end + 1, close)
      end = close + 1
    }
    const lower = name.toLowerCase()
    const kind =
      element || LEGACY_ELEMENTS.has(lower) ? 'pseudo-element' : 'pseudo-class'
    return {
      simple: {
        kind,
        text:
          kind === 'pseudo-element' && !element
            ? `:${text.slice(at, end)}`
            : text.slice(at, end),
        name: lower,
        ...(arg !== undefined ? { arg } : {}),
      },
      end,
    }
  }
  const name = IDENT.exec(rest)?.[0]
  if (!name)
    throw new Error(
      `Cannot read selector ${JSON.stringify(text)} at ${JSON.stringify(rest)}`,
    )
  return {
    simple: { kind: 'type', text: name, name: name.toLowerCase() },
    end: at + name.length,
  }
}

function closing(text: string, open: number, o: string, c: string): number {
  let depth = 0
  let quote = ''
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === o) depth++
    else if (ch === c && --depth === 0) return i
  }
  throw new Error(`Unclosed ${o} in selector ${JSON.stringify(text)}`)
}

const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, '$2')
const unescape = (name: string) => name.replace(/\\(.)/g, '$1')

export type Specificity = [number, number, number]

export function specificity(selector: ComplexSelector): Specificity {
  const total: Specificity = [0, 0, 0]
  for (const compound of selector.compounds)
    for (const simple of compound.simples) add(total, simpleSpecificity(simple))
  return total
}

function simpleSpecificity(simple: Simple): Specificity {
  switch (simple.kind) {
    case 'id':
      return [1, 0, 0]
    case 'class':
    case 'attribute':
      return [0, 1, 0]
    case 'type':
    case 'pseudo-element':
      return [0, 0, 1]
    case 'pseudo-class': {
      if (simple.name === 'where') return [0, 0, 0]
      if (
        ['is', 'not', 'has', 'matches'].includes(simple.name) &&
        simple.arg !== undefined
      )
        return parseSelectorList(simple.arg)
          .map(specificity)
          .reduce((max, s) => (compare(s, max) > 0 ? s : max), [
            0, 0, 0,
          ] as Specificity)
      return [0, 1, 0]
    }
    default:
      return [0, 0, 0]
  }
}

const add = (a: Specificity, b: Specificity) => {
  a[0] += b[0]
  a[1] += b[1]
  a[2] += b[2]
}

export const compare = (a: Specificity, b: Specificity) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** What the page's scripts change at runtime, read from the scripts. */
export interface Dynamic {
  /** Classes a script adds, removes or toggles. */
  stateClasses: ReadonlySet<string>
  /** Of those, the ones set on the document element (`.js`). */
  documentClasses: ReadonlySet<string>
  /** Attributes a script sets, plus the aria and `hidden`/`open` ones a page toggles. */
  dynamicAttributes: ReadonlySet<string>
  /** What a script may build: `.class` names and tag names. */
  built?: ReadonlySet<string>
  /**
   * State classes some element already carries in the markup. Such an element
   * starts in that state, and a rule naming only the class matches it.
   */
  markupStates?: ReadonlySet<string>
}

export interface ContextPlan {
  root?: string
  states?: string[]
  /**
   * The static selector of the elements that provide the context, when no
   * class names them; only those that hold a reader take part.
   */
  match?: string
}

export interface SelectorPlan {
  selector: ComplexSelector
  /** Set when the selector has no toned form. */
  structural?: string
  /** The static selector the markup is matched with. */
  match: string
  /** `'@within …'` keys, outermost ancestor first. */
  within: string[]
  /** Subject condition keys, in order (`:hover`, `:on`, `:nth-child(2)`). */
  conditions: string[]
  pseudoElement?: string
  /** Local states the conditions need, by alias. */
  states: Record<string, string>
  contexts: Record<string, ContextPlan>
  /**
   * Set when a universal subject was kept because the rule only sets what
   * an animation reads: it applies to the matched elements that animate.
   */
  animatedOnly?: boolean
}

/** The site system's built-in attribute states, by their one selector. */
const BUILT_IN_ATTRIBUTE_STATES: Record<string, string> = {
  '[aria-current="page"]': 'current',
  '[aria-pressed="true"]': 'pressed',
  '[aria-expanded="true"]': 'expanded',
  '[open]': 'open',
}

/** Pseudo-classes the core offers without a declaration. */
const BUILT_IN_STATES = new Set([
  'hover',
  'focus',
  'focus-visible',
  'focus-within',
  'active',
])

/** Pseudo-classes a context offers without a declaration. */
const BUILT_IN_CONTEXT_STATES = new Set([
  'hover',
  'focus',
  'focus-visible',
  'focus-within',
  'active',
])

const DOCUMENT_TAGS = new Set(['html', 'body'])

const ALWAYS_DYNAMIC_ATTRIBUTE =
  /^(aria-|hidden$|open$|disabled$|checked$|data-state$)/

export const stateName = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(\d)/, 's-$1')

const attributeSelector = (name: string) => `[data-${name}]`

/**
 * Whether the markup alone decides a selector: tags, classes, ids,
 * attributes, any combinator, and `:not()` of the same. Given what scripts
 * change, a state class or a dynamic attribute is not static either.
 */
export function isStaticSelector(
  selector: ComplexSelector,
  dynamic?: Dynamic,
): boolean {
  return selector.compounds.every((compound) =>
    compound.simples.every((simple) => {
      switch (simple.kind) {
        case 'type':
        case 'universal':
        case 'id':
          return true
        case 'class':
          return !dynamic?.stateClasses.has(simple.name)
        case 'attribute':
          return !dynamic || !isDynamicAttribute(simple, dynamic)
        case 'pseudo-class':
          return isStaticNot(simple, dynamic)
        default:
          return false
      }
    }),
  )
}

const isStaticNot = (simple: Simple, dynamic?: Dynamic) =>
  simple.kind === 'pseudo-class' &&
  simple.name === 'not' &&
  simple.arg !== undefined &&
  parseSelectorList(simple.arg).every((inner) =>
    isStaticSelector(inner, dynamic),
  )

const isSibling = (compound: Compound | undefined) =>
  compound?.combinator === '+' || compound?.combinator === '~'

export function isDynamicAttribute(simple: Simple, dynamic: Dynamic) {
  return (
    simple.kind === 'attribute' &&
    (dynamic.dynamicAttributes.has(simple.name) ||
      ALWAYS_DYNAMIC_ATTRIBUTE.test(simple.name))
  )
}

export function planSelector(
  selector: ComplexSelector,
  dynamic: Dynamic,
  options: {
    /**
     * The rule sets only what an animation reads (`animation-play-state`),
     * which does nothing on an element with no animation. A universal
     * subject under a named ancestor then stands for the descendants that
     * animate, which the markup and the stylesheet name.
     */
    animatedOnly?: boolean
  } = {},
): SelectorPlan {
  const plan: SelectorPlan = {
    selector,
    match: '',
    within: [],
    conditions: [],
    states: {},
    contexts: {},
  }
  const fail = (reason: string) => ({ ...plan, structural: reason })
  const { compounds } = selector
  if (!compounds.length) return fail('empty selector')
  if (compounds.some((c) => c.simples.some((s) => s.kind === 'nesting')))
    return fail('unresolved & selector')

  const matchParts: { combinator: Compound['combinator']; text: string }[] = []
  const last = compounds.length - 1
  for (let index = 0; index < compounds.length; index++) {
    const compound = compounds[index]!
    const subject = index === last
    const statics: Simple[] = []
    const dynamicSimples: Simple[] = []
    for (const simple of compound.simples) {
      if (simple.kind === 'pseudo-element') {
        if (!subject)
          return fail(`pseudo-element ${simple.text} before the subject`)
        if (plan.pseudoElement) return fail('two pseudo-elements')
        plan.pseudoElement = simple.text
      } else if (
        simple.kind === 'class' &&
        dynamic.stateClasses.has(simple.name)
      )
        dynamicSimples.push(simple)
      else if (isDynamicAttribute(simple, dynamic)) dynamicSimples.push(simple)
      else if (isStaticNot(simple, dynamic)) statics.push(simple)
      else if (simple.kind === 'pseudo-class') {
        if (simple.name === 'root') {
          statics.push({ kind: 'type', text: 'html', name: 'html' })
          continue
        }
        dynamicSimples.push(simple)
      } else statics.push(simple)
    }
    const staticText = statics.map((s) => s.text).join('') || '*'
    // A sibling the subject or an ancestor follows is the markup's to decide
    // only while no state of its own is read.
    if (isSibling(compounds[index + 1]) && dynamicSimples.length)
      return fail(
        `sibling ${compound.simples.map((s) => s.text).join('')} is read in a state; a sibling state needs a relation`,
      )
    const ownElement = statics.some(
      (s) => s.kind !== 'universal' && s.kind !== 'pseudo-class',
    )
    const documentLevel = statics.every(
      (s) =>
        (s.kind === 'type' && DOCUMENT_TAGS.has(s.name)) ||
        s.kind === 'universal',
    )

    if (subject) {
      if (!ownElement) {
        // A state the markup already sets names the elements that carry it:
        // they are the subject, under that state.
        const carried = dynamicSimples.find(
          (simple) =>
            simple.kind === 'class' && dynamic.markupStates?.has(simple.name),
        )
        if (carried && !statics.length) {
          for (const simple of dynamicSimples) {
            const condition = subjectCondition(simple, dynamic, plan)
            if (typeof condition === 'object') return fail(condition.reason)
            plan.conditions.push(condition)
          }
          matchParts.push({
            combinator: compound.combinator,
            text: carried.text,
          })
          continue
        }
        // A child of a part is each child the markup gives that part: few,
        // and known. A descendant at any depth is not.
        const parent = matchParts[matchParts.length - 1]
        if (
          compound.combinator === '>' &&
          parent?.text &&
          parent.text !== '*' &&
          !DOCUMENT_TAGS.has(parent.text)
        ) {
          for (const simple of dynamicSimples) {
            const condition = subjectCondition(simple, dynamic, plan)
            if (typeof condition === 'object') return fail(condition.reason)
            plan.conditions.push(condition)
          }
          matchParts.push({ combinator: '>', text: staticText })
          continue
        }
        if (
          options.animatedOnly &&
          index > 0 &&
          !dynamicSimples.length &&
          statics.every((s) => s.kind === 'universal')
        ) {
          plan.animatedOnly = true
          matchParts.push({ combinator: compound.combinator, text: '*' })
          continue
        }
        const placedClass = dynamicSimples.find((s) => s.kind === 'class')
        if (placedClass && !statics.length)
          return fail(
            `no markup carries ${placedClass.text}; only a script adds it, so no part says which element it styles`,
          )
        if (compounds.length === 1 || documentLevel)
          return fail(
            statics.length || !dynamicSimples.length
              ? 'document-level rule (*, html, body or :root) has no part'
              : `${selector.text} has no element of its own (universal subject)`,
          )
        return fail(
          `${selector.text} has no element of its own (universal subject)`,
        )
      }
      // `html`, `body` and `:root` are the document sketch's own parts; only
      // a universal subject (`*`) stays the whole document.
      if (documentLevel && statics.some((s) => s.kind === 'universal'))
        return fail('document-level rule (*, html, body or :root) has no part')
      for (const simple of dynamicSimples) {
        const condition = subjectCondition(simple, dynamic, plan)
        if (typeof condition === 'object') return fail(condition.reason)
        plan.conditions.push(condition)
      }
      matchParts.push({ combinator: compound.combinator, text: staticText })
      continue
    }

    // An ancestor.
    if (dynamicSimples.length > 1)
      return fail(
        `ancestor ${compound.simples.map((s) => s.text).join('')} holds more than one state; @within reads one state`,
      )
    const state = dynamicSimples[0]
    // The state an ancestor context declares, by alias.
    const ancestorAlias = (state: Simple): string | { reason: string } => {
      if (
        state.kind === 'pseudo-class' &&
        BUILT_IN_CONTEXT_STATES.has(state.name) &&
        state.arg === undefined
      )
        return state.name
      const condition = subjectCondition(state, dynamic, plan)
      if (typeof condition === 'object') return condition
      if (
        state.kind === 'pseudo-class' &&
        !(condition.slice(1) in plan.states)
      ) {
        // A `:not(.in)` is a state the ancestor declares, named after the
        // selector it matches. Other pseudo-classes declare their own.
        const alias = stateName(condition)
        plan.states[alias] = condition
        return alias
      }
      return condition.slice(1)
    }
    if (
      state &&
      !statics.length &&
      matchParts.length &&
      !(state.kind === 'class' && dynamic.documentClasses.has(state.name))
    ) {
      // An ancestor known only by its state (`.dots [aria-current] i`): the
      // elements at its position that hold a reader provide the context.
      const alias = ancestorAlias(state)
      if (typeof alias === 'object') return fail(alias.reason)
      const before = compounds[index - 1]!.simples.filter(
        (s) => s.kind === 'class' || s.kind === 'id' || s.kind === 'type',
      )
      const context = stateName(
        `${before.length ? primaryName(before) : 'item'}-${state.name}`,
      )
      matchParts.push({ combinator: compound.combinator, text: '*' })
      plan.contexts[context] = {
        match: joinMatch(matchParts),
        states: [alias],
      }
      plan.within.push(`@within ${context}:${alias}`)
      continue
    }
    if (state) {
      if (!statics.length || documentLevel) {
        // A document context: the root element provides it.
        if (
          state.kind === 'class' &&
          (dynamic.documentClasses.has(state.name) || documentLevel)
        ) {
          const name = stateName(state.name)
          plan.contexts[name] = { root: attributeSelector(name) }
          plan.within.push(`@within ${name}`)
        } else if (
          state.kind === 'attribute' &&
          documentLevel &&
          statics.length
        ) {
          const name = stateName(state.text)
          plan.contexts[name] = { root: state.text }
          plan.within.push(`@within ${name}`)
        } else if (
          state.kind === 'pseudo-class' &&
          documentLevel &&
          statics.length
        ) {
          // `html:not(.js)`: the root provides it while it matches.
          const condition = subjectCondition(state, dynamic, plan)
          if (typeof condition === 'object') return fail(condition.reason)
          const name = stateName(condition)
          plan.contexts[name] = { root: condition }
          plan.within.push(`@within ${name}`)
        } else
          return fail(
            `ancestor ${state.text} is a state with no element to provide it`,
          )
        if (
          compound.combinator === '>' ||
          compounds[index + 1]?.combinator === '>'
        )
          return fail('child combinator next to a document context')
        continue
      }
      const context = stateName(primaryName(statics))
      const alias = ancestorAlias(state)
      if (typeof alias === 'object') return fail(alias.reason)
      const declared = (plan.contexts[context] ??= {})
      declared.states = [...new Set([...(declared.states ?? []), alias])]
      plan.within.push(`@within ${context}:${alias}`)
    }
    matchParts.push({ combinator: compound.combinator, text: staticText })
  }
  plan.match = joinMatch(matchParts)
  return plan
}

const joinMatch = (
  parts: { combinator: Compound['combinator']; text: string }[],
) =>
  parts
    .map((part, i) =>
      i === 0
        ? part.text
        : `${part.combinator === ' ' ? ' ' : ` ${part.combinator} `}${part.text}`,
    )
    .join('')

function primaryName(statics: Simple[]): string {
  const named =
    statics.find((s) => s.kind === 'class') ??
    statics.find((s) => s.kind === 'id') ??
    statics[0]!
  return named.kind === 'attribute'
    ? named.name.replace(/^data-/, '')
    : named.name
}

/** A subject condition key, declaring the local state it needs. */
function subjectCondition(
  simple: Simple,
  dynamic: Dynamic,
  plan: SelectorPlan,
): string | { reason: string } {
  if (simple.kind === 'class') {
    const name = stateName(simple.name)
    plan.states[name] = attributeSelector(name)
    return `:${name}`
  }
  if (simple.kind === 'attribute') {
    const builtIn =
      BUILT_IN_ATTRIBUTE_STATES[
        simple.text.replace(/'/g, '"').replace(/\s+/g, '')
      ]
    if (builtIn) return `:${builtIn}`
    const name = stateName(simple.text)
    plan.states[name] = simple.text
    return `:${name}`
  }
  if (simple.name === 'not' && simple.arg !== undefined) {
    const inner = parseSelectorList(simple.arg)
    if (inner.length !== 1 || inner[0]!.compounds.length !== 1)
      return { reason: `complex :not(${simple.arg.trim()}) has no toned form` }
    const parts = inner[0]!.compounds[0]!.simples.map((s) => {
      if (s.kind === 'class' && dynamic.stateClasses.has(s.name)) {
        const name = stateName(s.name)
        return attributeSelector(name)
      }
      return s.text
    })
    return `:not(${parts.join('')})`
  }
  if (simple.name === 'has' && simple.arg !== undefined) {
    // What it holds, with each state class as the attribute toned sets. A
    // class the markup keeps only as a name is gone in the port.
    let kept: string | undefined
    const held = simple.arg
      .trim()
      .replace(/([.#])(-?[_a-zA-Z][-\w]*)/g, (text, sigil: string, name) => {
        if (sigil === '.' && dynamic.stateClasses.has(name))
          return attributeSelector(stateName(name))
        kept ??= text
        return text
      })
    if (kept)
      return {
        reason: `${simple.text} names ${kept}, which the port does not keep; :has() reads tags, attributes and states`,
      }
    const name = stateName(`has-${held}`)
    plan.states[name] = `:has(${held})`
    return `:${name}`
  }
  if (['is', 'where', 'matches', 'any'].includes(simple.name))
    return { reason: `${simple.text} has no toned form` }
  if (BUILT_IN_STATES.has(simple.name) && simple.arg === undefined)
    return simple.text
  // Any other pseudo-class (`:first-child`, `:nth-child(2)`, `:disabled`) is
  // a state the brand declares, named after the selector it matches.
  const name = stateName(simple.text)
  plan.states[name] = simple.text
  return `:${name}`
}
