import type { HostConditions } from '@toned/core'
import { animationOf } from '@toned/core/motion'
import { type Base, registerNativeHost } from '@toned/core/stylesheet'

import { attachPart } from '../attach-part.ts'
import { addWith, supportsRefCleanup } from '../host-props.ts'
import type { ReactHost } from '../runtime-config.ts'
import {
  drivenStyle,
  markDriven,
  motionDriver,
  playPartAnimation,
  takeTiming,
} from './native-animation.ts'

// oxlint-disable-next-line typescript/no-explicit-any -- host elements, events and caller props are platform-specific at this adapter boundary.
type AnyValue = any

type Ref = AnyValue

function getProps(this: Base, elementKey: string, conditions?: HostConditions) {
  let host: Ref
  let detach: (() => void) | undefined
  const ref = (current: Ref, caller?: AnyValue) => {
    detach?.()
    detach = undefined
    host = current
    if (!current) return
    const adapter = this.config.nativeHost
    if (!adapter)
      throw new Error(
        '[toned/native] Configure nativeHost with a declared renderer adapter; setNativeProps alone does not establish support.',
      )
    const unregister = registerNativeHost(current, adapter)
    // A caller's per-instance animation timing retimes the player; the host
    // never receives the CSS fields.
    const callerStyle = caller?.style ? { ...caller.style } : undefined
    const timing = takeTiming(callerStyle)
    const hostCaller = callerStyle ? { ...caller, style: callerStyle } : caller
    try {
      const release = attachPart(
        this,
        elementKey,
        current,
        result,
        hostCaller,
        conditions,
      )
      let stop: () => void
      try {
        // A driver plays the animation from the rendered style instead.
        stop = playPartAnimation(
          current,
          driver ? undefined : animation,
          timing,
          this.config.motion,
        )
      } catch (error) {
        release()
        throw error
      }
      detach = () => {
        stop()
        release()
        // Base completes ownership release in its queued detach reconciliation.
        queueMicrotask(unregister)
      }
    } catch (error) {
      unregister()
      throw error
    }
    return supportsRefCleanup ? detach : undefined
  }

  let result: Record<string, AnyValue>
  let animation: ReturnType<typeof animationOf>

  // Bridge parameters surface as PROPS here — native has no pseudo-elements,
  // so `--toned-b-placeholder-color` becomes placeholderTextColor et al.
  const surfaceBridgeProps = (props: Record<string, AnyValue>) => {
    const mapping = this.config.bridgeProps
    const style = props['style']
    if (!mapping || !style) return props
    for (const varName in mapping) {
      if (varName in style) {
        const propName = mapping[varName]
        if (propName !== undefined) props[propName] = style[varName]
        delete style[varName]
      }
    }
    return props
  }

  if (this.matcher.interactions[elementKey]) {
    const resting = this.getRestingStyle(elementKey, conditions?.readSizes())
    animation = animationOf(resting)
    result = {
      ref,
      ...resting,
      ...Object.fromEntries(
        [
          ['onPressIn', ':active', true],
          ['onPressOut', ':active', false],
          ['onHoverIn', ':hover', true],
          ['onHoverOut', ':hover', false],
          ['onFocus', ':focus', true],
          ['onBlur', ':focus', false],
        ].map(([event, pseudo, on]) => [
          event,
          () => {
            if (!host) return
            const owner = this.eventOwner(host)
            owner.setElementActive(
              elementKey,
              pseudo as string,
              host,
              on as boolean,
            )
            owner.applyState(
              {
                [`${elementKey}${pseudo}`]: owner.anyElementActive(
                  elementKey,
                  pseudo as string,
                ),
              },
              { triggerKey: elementKey, pseudo: pseudo as string },
            )
          },
        ]),
      ),
    }
  } else {
    const current = this.getCurrentStyle(elementKey, conditions?.readSizes())
    animation = animationOf(current)
    result = { ref, ...current }
  }

  surfaceBridgeProps(result)

  // A `container` token's WEB paint (`container-type`/`container-name`) has
  // no native analogue — the binding measures the element instead (see
  // measureContainerProps below). RN warns on unknown style props, so both
  // are stripped rather than passed through.
  const style = result['style']
  if (style && typeof style === 'object') {
    delete (style as Record<string, unknown>)['containerType']
    delete (style as Record<string, unknown>)['containerName']
  }

  // A driver plays an animation through the element it renders the part with,
  // and a shape is never rendered through it (see renderHost): its style, whose
  // first frame hides the part, would hold the shape there for good.
  const driver =
    this.elementKind(elementKey) === 'shape'
      ? undefined
      : motionDriver(animation, this.config.motion)
  const played = animation
  if (!driver || !played) {
    addWith(result, { platform: 'native' })
    return result
  }
  addWith(result, {
    platform: 'native',
    drive: (timing) => drivenStyle(driver, played, timing),
  })
  return markDriven(result)
}

// The native integration owns concrete View/Text/Image components. The core
// package has no React Native dependency and cannot choose a renderer for an app.
// Resolution remains lazy; install this resolver and nativeHost together in the
// host passed to TonedProvider.
function resolveElement(type?: string): never {
  throw new Error(
    `Native element families need a host resolveElement (got $kind ${JSON.stringify(
      type,
    )}). Pass resolveElement and nativeHost through the TonedProvider host before the first bound component renders — ` +
      'map view→View, text→Text, image→Image and pressable→Pressable from the selected renderer. ' +
      'toned-react ships no native default because it has no react-native dependency.',
  )
}

export const nativeHost: ReactHost = Object.freeze({
  initRef: () => {},
  initInteraction: () => {},
  platform: 'native',
  // Conventional bridge names (see BridgeConfig): a host renaming its bridges
  // overrides this map via setConfig.
  bridgeProps: {
    '--toned-b-placeholder-color': 'placeholderTextColor',
    '--toned-b-selection-color': 'selectionColor',
  },
  getProps,
  resolveElement,
  // The runtime container-query measurement seam: RN reports an element's
  // laid-out size through onLayout, which fires again only when the size
  // actually changes — the bounded native mirror of a ResizeObserver.
  measureContainerProps: (onSize: (width: number) => void) => ({
    onLayout: (e: { nativeEvent?: { layout?: { width?: number } } }) => {
      const w = e?.nativeEvent?.layout?.width
      if (typeof w === 'number') onSize(w)
    },
  }),
})
