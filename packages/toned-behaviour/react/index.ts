/**
 * React for behaviours: render a behaviour's parts on the server and bind the
 * web host to them once mounted.
 *
 * `useBehaviour` creates one kernel instance per component. Its prop bags
 * spread beside a toned element's props, so a server render writes the same
 * attributes the web host writes. On mount the host binds that instance to
 * the rendered markup and owns every listener, observer and frame; React
 * re-renders from the instance's state. Options are read once, like an
 * uncontrolled input's default value.
 *
 * @module react
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

import {
  createBehaviour,
  type Behaviour,
  type BehaviourInstance,
  type HoldReason,
  type InstanceOptions,
} from '../kernel.ts'
import { bind, toAttributes, type WebEnvironment } from '../web/index.ts'

/** The props a part spreads: ARIA and `data-*` attributes, and the few React names them. */
export interface BehaviourProps {
  readonly [attribute: `aria-${string}` | `data-${string}`]: string
  readonly id?: string
  readonly role?: string
  readonly tabIndex?: number
  readonly hidden?: boolean
}

export interface UseBehaviour<
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
> {
  readonly instance: BehaviourInstance<S, I, P, H>
  readonly state: S
  /** Spread on the element that contains every part. */
  readonly root: BehaviourProps & {
    /** A callback ref, so it fits any element's `ref`. */
    readonly ref: (element: HTMLElement | null) => void
  }
  props(part: P, item?: number): BehaviourProps
}

export function useBehaviour<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(
  behaviour: Behaviour<O, S, I, P, H>,
  options: InstanceOptions<O> = {},
  environment?: WebEnvironment,
): UseBehaviour<S, I, P, H> {
  const [instance] = useState(() => createBehaviour(behaviour, options))
  const state = useSyncExternalStore(
    instance.subscribe,
    instance.state,
    instance.state,
  )
  const mounted = useRef<HTMLElement | null>(null)
  const ref = useCallback((element: HTMLElement | null) => {
    mounted.current = element
  }, [])
  const [env] = useState(() => environment)

  useEffect(() => {
    const element = mounted.current
    if (!element) return undefined
    return bind(instance, element, env).detach
  }, [instance, env])

  const props = (part: P, item = 0) =>
    reactProps(toAttributes(instance.semantics(part, item)))
  const rootPart = 'Root' in behaviour.parts ? props('Root' as P) : {}
  return {
    instance,
    state,
    root: {
      ...(instance.id ? { id: instance.id } : {}),
      ...rootPart,
      'data-behaviour': behaviour.name,
      ref,
    },
    props,
  }
}

function reactProps(attributes: Record<string, string>): BehaviourProps {
  const props: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'tabindex') props['tabIndex'] = Number(value)
    else if (key === 'hidden') props['hidden'] = true
    else props[key] = value
  }
  return props as BehaviourProps
}
