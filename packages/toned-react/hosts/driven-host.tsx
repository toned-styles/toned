import {
  createElement,
  type ElementType,
  useCallback,
  useLayoutEffect,
  useRef,
} from 'react'

// oxlint-disable-next-line typescript/no-explicit-any -- host props are forwarded to an arbitrary animated component.
type AnyValue = any

type Held = { ref: (node: object | null) => AnyValue; cleanup: unknown }

const release = (held: Held | undefined) => {
  if (!held) return
  if (typeof held.cleanup === 'function') held.cleanup()
  else held.ref(null)
}

/**
 * Renders a part through a motion driver's element. An animated component
 * attaches the ref it was first given and keeps it, while a part's ref is new
 * on each render and re-attaches the part's state: the host is captured once
 * and each new ref is handed it after the commit, as React does for a host.
 */
export function DrivenHost({
  component,
  props,
}: {
  component: ElementType
  props: Record<string, AnyValue>
}) {
  const { ref, ...rest } = props
  const host = useRef<object | null>(null)
  const held = useRef<Held | undefined>(undefined)
  const capture = useCallback((node: object | null) => {
    host.current = node
  }, [])
  useLayoutEffect(() => {
    if (held.current?.ref === ref) return
    release(held.current)
    held.current = undefined
    const node = host.current
    if (node && typeof ref === 'function')
      held.current = { ref, cleanup: ref(node) }
  })
  useLayoutEffect(
    () => () => {
      release(held.current)
      held.current = undefined
    },
    [],
  )
  return createElement(component, { ...rest, ref: capture })
}
