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
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'

import {
  createBehaviour,
  type Behaviour,
  type BehaviourInstance,
  type HoldReason,
  type InstanceOptions,
} from '../kernel.ts'
import { bind, type WebEnvironment } from '../web/index.ts'

/** Attributes as React props: `tabIndex`, a boolean `hidden`, the rest as written. */
export type BehaviourProps = Record<string, string | number | boolean>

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
    readonly ref: RefObject<HTMLElement | null>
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
  const ref = useRef<HTMLElement | null>(null)
  const [env] = useState(() => environment)

  useEffect(() => {
    const element = ref.current
    if (!element) return undefined
    return bind(instance, element, env).detach
  }, [instance, env])

  const props = (part: P, item = 0) =>
    reactProps(instance.attributes(part, item))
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
  const props: BehaviourProps = {}
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'tabindex') props.tabIndex = Number(value)
    else if (key === 'hidden') props.hidden = true
    else props[key] = value
  }
  return props
}
