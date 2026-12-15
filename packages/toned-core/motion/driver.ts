import type { NativeAnimation } from '../system/animations.ts'
import { transformMotionProperties } from './channels.ts'

/**
 * Plays native system animations off the JavaScript thread. Toned's own
 * player paints each frame from the JavaScript thread, which stalls while a
 * screen mounts; a driver hands the animation to a library that runs it on
 * the UI thread (Reanimated's CSS animations, say).
 *
 * `element` returns the component that plays an animated part in place of the
 * host component `target`; return the same component for the same target.
 * `style` returns the style fields that play `animation` on it; Toned asks
 * again only when the animation or one instance's timing changes, and hands
 * the same object back otherwise, so a re-render never starts it again.
 *
 * Under the reduced-motion preference Toned's player still draws a resting
 * animation's static frame, and the driver is not used.
 */
export type NativeMotionDriver = {
  element: (target: unknown) => unknown
  style: (animation: NativeAnimation) => Record<string, unknown>
}

/**
 * The animation's keyframes as React Native styles: translateX, translateY,
 * rotate and scale fold into a `transform` list, a bare rotation becomes
 * degrees, and `from` and `to` stay as they were declared.
 */
export function nativeKeyframes(
  animation: Pick<NativeAnimation, 'keyframes'>,
): Record<string, Record<string, unknown>> {
  const frames: Record<string, Record<string, unknown>> = {}
  for (const [selector, frame] of Object.entries(animation.keyframes)) {
    const style: Record<string, unknown> = {}
    const transform: Record<string, unknown>[] = []
    for (const [property, value] of Object.entries(frame)) {
      if (!(transformMotionProperties as readonly string[]).includes(property))
        style[property] = value
    }
    for (const property of transformMotionProperties) {
      if (!(property in frame)) continue
      const value = frame[property]
      transform.push({
        [property]:
          property === 'rotate' && typeof value === 'number'
            ? `${value}deg`
            : value,
      })
    }
    if (transform.length) style['transform'] = transform
    frames[selector] = style
  }
  return frames
}
