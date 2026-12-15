/**
 * CSS text for `transform` and `boxShadow`, read into React Native's forms.
 *
 * An author writes `transform: 'rotate(180deg)'` or `boxShadow: '0 1px 0 #fff inset'` once,
 * for both platforms: the web uses the text as CSS, and the native backend reads it here into
 * the operation list and shadow layers React Native draws. Each distinct text is read once and
 * the frozen result reused, so a value that recurs on every resolution costs a lookup.
 *
 * Only what native can draw is read: lengths in `px` (or a bare 0), angles in deg, rad, grad
 * or turn. Anything else, a percentage or an `em` for instance, throws with the field named
 * rather than drawing something different from the web.
 *
 * @module backends/native-css
 */

export type NativeTransformOperation = Readonly<
  Record<string, number | string | readonly number[]>
>

export type NativeShadowLayer = Readonly<{
  offsetX: number
  offsetY: number
  blurRadius: number
  spreadDistance: number
  color: string
  inset?: true
}>

/** Distinct texts kept; an app's set is small, and a runaway generator clears it, not grows it. */
const CACHE_LIMIT = 512

function memo<T>(read: (text: string) => T): (text: string) => T {
  const cache = new Map<string, T>()
  return (text) => {
    const hit = cache.get(text)
    if (hit !== undefined) return hit
    const value = read(text)
    if (cache.size >= CACHE_LIMIT) cache.clear()
    cache.set(text, value)
    return value
  }
}

/** Splits on `separator` outside parentheses, so `rgba(0, 0, 0, .1)` stays whole. */
function splitTop(text: string, separator: RegExp): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(') depth++
    else if (char === ')') depth--
    if (depth === 0 && separator.test(char)) {
      if (current.trim()) parts.push(current.trim())
      current = ''
    } else current += char
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i

function number(text: string, field: string): number {
  if (!NUMBER.test(text))
    throw new Error(
      `Toned native backend: ${field} requires a number, not ${text}`,
    )
  return Number(text)
}

function length(text: string, field: string): number {
  if (text.endsWith('px')) return number(text.slice(0, -2), field)
  if (NUMBER.test(text) && Number(text) === 0) return 0
  throw new Error(
    `Toned native backend: ${field} requires a px length, not ${text}`,
  )
}

const TURN: Record<string, number> = { deg: 1, grad: 0.9, turn: 360 }

function angle(text: string, field: string): string {
  const match = /^(.*?)(deg|rad|grad|turn)$/.exec(text)
  if (!match) {
    if (NUMBER.test(text) && Number(text) === 0) return '0deg'
    throw new Error(
      `Toned native backend: ${field} requires an angle, not ${text}`,
    )
  }
  const value = number(match[1]!, field)
  if (match[2] === 'rad') return `${value}rad`
  return `${Number((value * TURN[match[2]!]!).toFixed(6))}deg`
}

const ANGLES = new Set([
  'rotate',
  'rotateX',
  'rotateY',
  'rotateZ',
  'skewX',
  'skewY',
])
const SCALES = new Set(['scaleX', 'scaleY'])

function operations(name: string, args: string[]): NativeTransformOperation[] {
  const field = `transform ${name}`
  const arity = (...counts: number[]) => {
    if (!counts.includes(args.length))
      throw new Error(
        `Toned native backend: unsupported transform ${name} with ${args.length} values`,
      )
  }
  if (ANGLES.has(name)) {
    arity(1)
    return [{ [name]: angle(args[0]!, field) }]
  }
  if (SCALES.has(name)) {
    arity(1)
    return [{ [name]: number(args[0]!, field) }]
  }
  switch (name) {
    case 'translateX':
    case 'translateY':
      arity(1)
      return [{ [name]: length(args[0]!, field) }]
    case 'translate':
      arity(1, 2)
      return [
        { translateX: length(args[0]!, field) },
        { translateY: args[1] === undefined ? 0 : length(args[1], field) },
      ]
    case 'scale': {
      arity(1, 2)
      const x = number(args[0]!, field)
      return args[1] === undefined
        ? [{ scale: x }]
        : [{ scaleX: x }, { scaleY: number(args[1], field) }]
    }
    case 'skew':
      arity(1, 2)
      return [
        { skewX: angle(args[0]!, field) },
        { skewY: args[1] === undefined ? '0deg' : angle(args[1], field) },
      ]
    case 'perspective':
      arity(1)
      return [{ perspective: length(args[0]!, field) }]
    case 'matrix': {
      arity(6)
      const [a, b, c, d, e, f] = args.map((arg) => number(arg, field)) as [
        number,
        number,
        number,
        number,
        number,
        number,
      ]
      return [
        {
          matrix: Object.freeze([
            a,
            b,
            0,
            0,
            c,
            d,
            0,
            0,
            0,
            0,
            1,
            0,
            e,
            f,
            0,
            1,
          ]),
        },
      ]
    }
    case 'matrix3d':
      arity(16)
      return [{ matrix: Object.freeze(args.map((arg) => number(arg, field))) }]
    default:
      throw new Error(`Toned native backend: unsupported transform ${name}`)
  }
}

/** `'translate(4px, -6px) scale(1.08)'` → `[{ translateX: 4 }, { translateY: -6 }, { scale: 1.08 }]`. */
export const parseTransform = memo(
  (text: string): readonly NativeTransformOperation[] => {
    const source = text.trim()
    if (source === 'none') return Object.freeze([])
    const result: NativeTransformOperation[] = []
    const call = /\s*([a-zA-Z0-9]+)\(([^()]*)\)\s*/y
    let at = 0
    while (at < source.length) {
      call.lastIndex = at
      const match = call.exec(source)
      if (!match)
        throw new Error(
          `Toned native backend: unsupported transform ${source.slice(at)}`,
        )
      const args = match[2]!.split(/\s*,\s*|\s+/).filter(Boolean)
      for (const op of operations(match[1]!, args))
        result.push(Object.freeze(op))
      at = call.lastIndex
    }
    return Object.freeze(result)
  },
)

/** `'0 1px 0 #fff inset, 0 18px 40px -18px rgba(0,0,0,.3)'` → React Native shadow layers. */
export const parseBoxShadow = memo(
  (text: string): readonly NativeShadowLayer[] => {
    const source = text.trim()
    if (source === 'none') return Object.freeze([])
    return Object.freeze(
      splitTop(source, /,/).map((layer) => {
        let inset = false
        const lengths: number[] = []
        let color: string | undefined
        for (const word of splitTop(layer, /\s/)) {
          if (word === 'inset') inset = true
          else if (/^[+-]?(?:\d|\.\d)/.test(word))
            lengths.push(length(word, 'boxShadow'))
          else if (color === undefined) color = word
          else
            throw new Error(
              `Toned native backend: boxShadow cannot read ${layer}`,
            )
        }
        if (lengths.length < 2 || lengths.length > 4)
          throw new Error(
            `Toned native backend: boxShadow layer ${layer} needs two to four lengths`,
          )
        const [offsetX, offsetY, blurRadius = 0, spreadDistance = 0] =
          lengths as [number, number]
        return Object.freeze({
          offsetX,
          offsetY,
          blurRadius,
          spreadDistance,
          color: color ?? 'black',
          ...(inset ? { inset: true as const } : {}),
        })
      }),
    )
  },
)

const LAYER_LENGTHS = [
  'offsetX',
  'offsetY',
  'blurRadius',
  'spreadDistance',
] as const
const LAYER_KEYS = new Set<string>([...LAYER_LENGTHS, 'color', 'inset'])

/** Validates React Native's own layer objects, so both spellings fail the same way. */
export function validateShadowLayers(value: unknown): void {
  if (!Array.isArray(value))
    throw new Error(
      'Toned native backend: boxShadow requires CSS text or an array of layers',
    )
  for (const layer of value as Record<string, unknown>[]) {
    if (!layer || typeof layer !== 'object')
      throw new Error(
        'Toned native backend: boxShadow layer requires an object',
      )
    for (const key of Object.keys(layer))
      if (!LAYER_KEYS.has(key))
        throw new Error(`Toned native backend: unsupported boxShadow ${key}`)
    for (const key of LAYER_LENGTHS) {
      const member = layer[key]
      const optional = key === 'blurRadius' || key === 'spreadDistance'
      if (member === undefined && optional) continue
      if (typeof member !== 'number' || !Number.isFinite(member))
        throw new Error(
          `Toned native backend: boxShadow ${key} requires a finite number`,
        )
    }
    if (layer['color'] !== undefined && typeof layer['color'] !== 'string')
      throw new Error('Toned native backend: boxShadow color requires a colour')
    if (layer['inset'] !== undefined && typeof layer['inset'] !== 'boolean')
      throw new Error(
        'Toned native backend: boxShadow inset requires a boolean',
      )
  }
}
