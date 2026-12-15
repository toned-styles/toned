/**
 * Plays a native part's system animation. The part's resolved style names
 * the animation (`animationOf`); the binding hands it to the keyframe player
 * once the host is attached, on the config's clock and reduced-motion
 * preference.
 *
 * Frames run on the JS thread through Toned's host writer, as transitions
 * do: one writer owns each host, so caller values still win and a re-render
 * never fights the player. A worklet library would need its own animated
 * host and could not see Toned's committed style.
 *
 * A ref re-runs on each render, so a host's player is kept across a ref
 * handoff that leaves the animation alone; a change of the animation starts
 * the new one, and the final detachment disposes it after the commit. One
 * instance's `$dynamic` timing is read when its player starts: a later change
 * to it (a list item's stagger delay, which follows its place in a list that
 * reorders) plays on, and does not send a part already drawn back to its
 * first frame.
 */
import {
  type AnimationController,
  attachAnimation,
  type MotionClock,
  type NativeAnimation,
  type NativeMotionDriver,
  type ReducedMotionSource,
} from '@toned/core/motion'

export type MotionConfig = {
  clock?: MotionClock
  reducedMotion?: boolean | ReducedMotionSource
  driver?: NativeMotionDriver
}

/** The CSS timing fields a part's `$dynamic` may set for one instance. */
export const TIMING_FIELDS = ['animationDelay', 'animationDuration'] as const

type Playing = {
  key: string
  controller: AnimationController
  generation: number
}

const players = new WeakMap<object, Playing>()

/** `'400ms'`, `'1.5s'` or a number of milliseconds. */
function milliseconds(value: unknown, field: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const match = /^(-?\d*\.?\d+)(ms|s)$/.exec(String(value).trim())
  if (!match)
    throw new Error(
      `[toned/native] ${field} ${JSON.stringify(value)} is not a time; pass milliseconds or a CSS time`,
    )
  return Number(match[1]) * (match[2] === 's' ? 1000 : 1)
}

/** Removes the timing fields from a caller style and returns them. */
export function takeTiming(
  style: Record<string, unknown> | undefined,
): Partial<Record<(typeof TIMING_FIELDS)[number], unknown>> {
  const timing: Partial<Record<(typeof TIMING_FIELDS)[number], unknown>> = {}
  if (!style) return timing
  for (const field of TIMING_FIELDS) {
    if (!(field in style)) continue
    if (style[field] != null) timing[field] = style[field]
    delete style[field]
  }
  return timing
}

/** The animation with one instance's timing applied. */
function retimed(
  animation: NativeAnimation,
  timing: ReturnType<typeof takeTiming>,
): NativeAnimation {
  if (timing.animationDelay == null && timing.animationDuration == null)
    return animation
  return {
    ...animation,
    ...(timing.animationDelay != null
      ? { delay: milliseconds(timing.animationDelay, 'animationDelay') }
      : {}),
    ...(timing.animationDuration != null
      ? {
          duration: milliseconds(timing.animationDuration, 'animationDuration'),
        }
      : {}),
  }
}

const keyOf = (animation: NativeAnimation) =>
  [
    animation.name,
    animation.duration,
    animation.delay,
    animation.easing,
    animation.iterations,
    animation.direction,
    animation.fillMode,
    animation.reducedMotion,
  ].join('|')

/**
 * The driver that plays `animation` now: the config's, unless the
 * reduced-motion preference stills a resting animation, whose static frame
 * Toned's player draws.
 */
export function motionDriver(
  animation: NativeAnimation | undefined,
  motion: MotionConfig | undefined,
): NativeMotionDriver | undefined {
  const driver = motion?.driver
  if (!driver || !animation) return undefined
  const preference = motion.reducedMotion
  const reduced =
    typeof preference === 'object' ? preference.current() : preference === true
  return reduced && animation.reducedMotion !== 'keep' ? undefined : driver
}

/** Each driver's styles by animation and timing: a few per animation, capped. */
const drivenStyles = new WeakMap<
  NativeMotionDriver,
  Map<string, Record<string, unknown>>
>()
const STYLES_KEPT = 256

/**
 * The driver's style for one instance's animation. The same animation and
 * timing hand back the same object, so a re-render does not start it again.
 */
export function drivenStyle(
  driver: NativeMotionDriver,
  animation: NativeAnimation,
  timing: ReturnType<typeof takeTiming>,
): Record<string, unknown> {
  const next = retimed(animation, timing)
  const key = `${keyOf(next)}|${next.paused ? 'paused' : 'running'}`
  let kept = drivenStyles.get(driver)
  if (!kept) drivenStyles.set(driver, (kept = new Map()))
  const known = kept.get(key)
  if (known) return known
  const style = driver.style(next)
  if (kept.size >= STYLES_KEPT) kept.delete(kept.keys().next().value!)
  kept.set(key, style)
  return style
}

/** Part props whose animation a driver plays: rendered with its element. */
const driven = new WeakSet<object>()
export const markDriven = <T extends object>(props: T): T => {
  driven.add(props)
  return props
}
export const isDriven = (props: object): boolean => driven.has(props)

/**
 * Plays `animation` on `host`, or stops what it played when the part no
 * longer names one. Returns the detachment, which disposes the player after
 * the commit unless the same host takes it back first.
 */
export function playPartAnimation(
  host: object,
  animation: NativeAnimation | undefined,
  timing: ReturnType<typeof takeTiming>,
  motion: MotionConfig | undefined,
): () => void {
  const current = players.get(host)
  if (!animation) {
    if (current) {
      players.delete(host)
      current.controller.dispose()
    }
    return () => {}
  }
  const next = retimed(animation, timing)
  // The animation as the stylesheet names it, without this instance's timing.
  const key = keyOf(animation)
  let playing = current
  if (!playing || playing.key !== key) {
    current?.controller.dispose()
    playing = {
      key,
      generation: 0,
      controller: attachAnimation(host, next, {
        ...(motion?.clock ? { clock: motion.clock } : {}),
        ...(motion?.reducedMotion !== undefined
          ? { reducedMotion: motion.reducedMotion }
          : {}),
      }),
    }
    players.set(host, playing)
  }
  if (next.paused) playing.controller.pause()
  else playing.controller.resume()
  const ticket = ++playing.generation
  const owned = playing
  return () => {
    queueMicrotask(() => {
      if (players.get(host) !== owned || owned.generation !== ticket) return
      players.delete(host)
      owned.controller.dispose()
    })
  }
}
