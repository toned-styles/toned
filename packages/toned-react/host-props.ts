import { isLiveStyle, type LiveStyle } from '@toned/core/stylesheet'
import { version } from 'react'

/** React 18 detaches through ref(null); React 19 also accepts returned cleanup. */
export const supportsRefCleanup = Number.parseInt(version, 10) >= 19

// oxlint-disable-next-line typescript/no-explicit-any -- host prop bags are forwarded to arbitrary host components and refs, whose value types are open.
type AnyValue = any

function flattenHostStyle(value: AnyValue): Record<string, AnyValue> {
  if (value == null || value === false) return {}
  if (Array.isArray(value))
    return Object.assign({}, ...value.map(flattenHostStyle))
  if (typeof value !== 'object') {
    throw new Error(
      '[toned] withProps.style requires a resolved style object or array of objects. Resolve registered native style IDs with StyleSheet.flatten, and express interaction styles in the stylesheet.',
    )
  }
  return value
}

/**
 * A part's `$dynamic` at render: values declared with this render, or a live
 * style whose `set` patches the host without one. Both sit above the part's
 * own styles and below a caller's `style`.
 */
function liveValues(value: AnyValue): {
  style: Record<string, AnyValue>
  live?: LiveStyle
} {
  if (value == null || value === false) return { style: {} }
  if (isLiveStyle(value)) return { style: value.get(), live: value }
  return { style: flattenHostStyle(value) }
}

/** CSS animation timing a part's `$dynamic` may set per instance. */
const TIMING_FIELDS = ['animationDelay', 'animationDuration'] as const

/**
 * A number of milliseconds is CSS time: React would write `210px`. Native
 * hosts take the timing in their ref, which retimes the part's player, and
 * never as a host style.
 */
function timedValues(
  style: Record<string, AnyValue>,
): Record<string, AnyValue> {
  if (!TIMING_FIELDS.some((field) => typeof style[field] === 'number'))
    return style
  const out = { ...style }
  for (const field of TIMING_FIELDS)
    if (typeof out[field] === 'number') out[field] = `${out[field]}ms`
  return out
}

function withoutTiming(style: AnyValue): AnyValue {
  if (!style || typeof style !== 'object' || Array.isArray(style)) return style
  if (!TIMING_FIELDS.some((field) => field in style)) return style
  const out = { ...style }
  for (const field of TIMING_FIELDS) delete out[field]
  return out
}

/** The timing fields an instance sets, as its merged style holds them. */
function timingOf(style: AnyValue): Record<string, unknown> {
  const timing: Record<string, unknown> = {}
  if (!style || typeof style !== 'object' || Array.isArray(style)) return timing
  for (const field of TIMING_FIELDS)
    if (style[field] != null) timing[field] = style[field]
  return timing
}

export type HostPropsOptions = {
  platform?: 'web' | 'native'
  /**
   * The style a motion driver plays the part's animation with, from one
   * instance's timing: handed to the host after the part's own style.
   */
  drive?: (timing: Record<string, unknown>) => Record<string, unknown>
}

export function addWith(
  obj: Record<string, AnyValue>,
  options: HostPropsOptions = {},
): Record<string, AnyValue> {
  const withProps = (
    props: Record<string, AnyValue> | false | null | undefined,
  ) => {
    if (!props) return obj

    const merged: Record<string, AnyValue> = {}

    for (const key in obj) {
      merged[key] = obj[key]
    }

    for (const key in props) {
      if (props[key] == null) continue
      if (key === '$dynamic' || key === '$animated') continue
      if (key[0] === '$')
        throw new Error(
          `[toned] with() takes host props, and "${key}" is a stylesheet key. Pass "style" for an inline value, or declare it in the stylesheet.`,
        )

      if (key === 'className') {
        merged[key] = merged[key] ? `${merged[key]} ${props[key]}` : props[key]
      } else if (key === 'style') {
        merged[key] = merged[key]
          ? {
              ...flattenHostStyle(merged[key]),
              ...flattenHostStyle(props[key]),
            }
          : flattenHostStyle(props[key])
      } else if (key === 'ref') {
        // Composed once below, including React 19 callback cleanup.
      } else if (key.startsWith('on') && typeof merged[key] === 'function') {
        const tonedHandler = merged[key]
        const userHandler = props[key]
        merged[key] = (...args: AnyValue[]) => {
          tonedHandler(...args)
          userHandler(...args)
        }
      } else {
        merged[key] = props[key]
      }
    }

    const dynamic = liveValues(props['$dynamic'])
    const values = { ...dynamic, style: timedValues(dynamic.style) }
    const live = values.live
    if (Object.keys(values.style).length)
      merged['style'] = {
        ...flattenHostStyle(obj['style']),
        ...values.style,
        ...flattenHostStyle(props['style']),
      }
    const callerStyle = {
      ...values.style,
      ...flattenHostStyle(props['style']),
    }
    // A style an animation library drives off the JavaScript thread (a
    // Reanimated useAnimatedStyle): only the library may read it, so it is
    // handed to the host as the last entry of a style array, never spread, and
    // Toned's writer never sees it.
    const played = options.drive?.(timingOf(merged['style']))
    if (options.platform === 'native')
      merged['style'] = withoutTiming(merged['style'])
    if (played) merged['style'] = [merged['style'] ?? {}, played]
    if (props['$animated'])
      merged['style'] = played
        ? [...merged['style'], props['$animated']]
        : [merged['style'] ?? {}, props['$animated']]

    const tonedRef = obj['ref']
    const userRef = props['ref']
    let detach: (() => void) | undefined
    merged['ref'] = (node: AnyValue, caller: AnyValue = {}) => {
      detach?.()
      detach = undefined
      if (!node) return
      const { $dynamic: _dynamic, $animated: _animated, ...hostProps } = props
      const tonedCleanup = tonedRef?.(node, {
        ...hostProps,
        ...caller,
        className: [props['className'], caller.className]
          .filter(Boolean)
          .join(' '),
        style: {
          ...callerStyle,
          ...flattenHostStyle(caller.style),
        },
      })
      // After the part's own owner, so live values win over its state writes.
      const liveDetach = live?.attach(node)
      const userCleanup =
        typeof userRef === 'function' ? userRef(node) : undefined
      if (userRef && typeof userRef !== 'function') userRef.current = node
      let attached = true
      detach = () => {
        if (!attached) return
        attached = false
        liveDetach?.()
        if (typeof tonedCleanup === 'function') tonedCleanup()
        else tonedRef?.(null)
        if (typeof userCleanup === 'function') userCleanup()
        else if (typeof userRef === 'function') userRef(null)
        else if (userRef) userRef.current = null
      }
      return supportsRefCleanup ? detach : undefined
    }
    return addWith(merged, options)
  }
  for (const name of ['with', 'withProps'])
    Object.defineProperty(obj, name, {
      value: withProps,
      enumerable: false,
      configurable: false,
    })

  return obj
}
