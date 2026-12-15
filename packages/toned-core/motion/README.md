# Portable host motion

`@toned/core/motion` animates committed Toned host outputs through the existing
differential writer. It does not create a second owner of native styles, DOM
styles or classes. It provides transitions between committed values on web and
native, and plays a system's animations (`defineAnimations`) on native; the web
plays those from the generated CSS.

```ts
import { attachMotion } from '@toned/core/motion'

const motion = attachMotion(host, {
  properties: ['opacity', 'width'],
  transition: { type: 'spring', stiffness: 170, damping: 26 },
  enter: { opacity: 0 },
  exit: { opacity: 0 },
  reducedMotion: true,
})
// Toned variant/state updates transition these properties without rendering.
// Retain host until the exit completes; removing it first cancels the animation.
if ((await motion.exit()) === 'finished') removeHost()
motion.dispose()
```

Call `attachMotion` after Toned's host attachment, from a committed ref or layout
phase. React applications use `useMotion` from `@toned/react/motion`, passing its
`ref` to a Toned part. Keep the options object stable with a module constant or
`useMemo`: changing its identity replaces the controller, cancelling its current
transition. A normal host with no Toned attachment is diagnosed.
There is exactly one motion controller per host, after all controller and caller
precedence has been resolved. Caller-owned values continue to win.

The supported vocabulary is the exported `motionProperties` list, in three kinds:

- **Numbers:** opacity, physical dimensions, insets, spacing and border radius
  (`numericMotionProperties`).
- **Colours:** `color`, `backgroundColor` and `borderColor`
  (`colorMotionProperties`). They interpolate in Oklab with premultiplied alpha,
  so a midpoint is perceptually halfway and a fade to `transparent` keeps its hue.
- **Transforms:** `translateX`, `translateY` (pixels, or dp on native), `rotate`
  (degrees), `scale`, `scaleX` and `scaleY` (`transformMotionProperties`). Each is
  its own channel, so a press can scale while a panel slides.

`supportsMotionProperty` provides a capability check. Numeric targets must
resolve to finite numbers on native; percentages and arbitrary CSS expressions on
native are rejected. Web interpolates finite numbers/pixel lengths. Valid computed
values such as `auto`, `normal`, percentages and multi-value shorthands jump to
their committed declaration without interpolation. Returning from such a value
to a numeric target also jumps, since no numeric starting point is available.
Unconfigured fields still update normally.

Colour targets come from the committed output. A token colour therefore resolves
through the active theme: on web the computed style resolves the theme's CSS
variables, and on native the renderer's current tokens give the literal. Native
colours must be literals (hex, `rgb()`, `hsl()`, `oklab()` or `oklch()`); a
`var()` on native is diagnosed. `enter` and `exit` take a colour string, which may
be `var(--token)` on web, or a token style such as `ui.t({ bgColor: 'muted' })`,
read when the phase starts.

Transforms are layout-safe: they never change layout, and an absent transform is
the identity (translate 0, rotate 0, scale 1), so a transform can animate to or
from "no transform". On web, motion writes the individual CSS properties
`translate`, `rotate` and `scale`. These compose with an authored `transform`,
applied before it, and sheets declare their targets with the same properties in
`'@platform web'`. On native, motion writes the `transform` array. Its translate,
rotate and scale entries come first, before the committed entries, and a committed
`perspective` stays first. Targets are read from the committed `transform` array
in `'@platform native'`. On web, `translateX` and `translateY` share one CSS
property, so naming either animates both. The same holds for `scaleX` and `scaleY`.

On web, computed styles resolve generated classes and CSS custom properties;
Toned temporarily writes the target during the same commit, samples it, and
restores the current animated value before paint. At completion, temporary inline
samples are removed so generated CSS regains control. CSS-only pseudo/media
changes that never cause a Toned host output are not observed: use Toned runtime
condition evaluation for those animated conditions. This avoids a polling observer
or a second CSS transition engine.

Timing accepts `duration` in milliseconds and an optional easing function.
Springs accept positive `stiffness`, `damping`, `mass` and `maxDuration` (default
10 seconds). An exact damped-oscillator solution performs bounded work per field;
interruption retains current position and velocity. Timing interruptions start
from the current visible value. Missing native fields reset immediately through
the registered host adapter instead of interpolating to an invented zero.

A controller schedules at most one animation frame and stops at rest. Same-host
ref handoffs preserve entry, transition and exit progress. Final detachment and
disposal cancel scheduled work, including stale callbacks. Disposal
never writes to a possibly reused host. Call `finish()` first when deliberately
removing motion from a still-mounted host and wishing to settle at its target.
Exit requires application-level presence retention; an exit interrupted by actual
host detachment resolves `cancelled`, while a completed exit resolves `finished`.
Committed target changes during exit are retained but do not reverse the exit.

`reducedMotion` accepts a boolean or a subscribable source. Setting it true settles
an active transition immediately. `webReducedMotion(window)` adapts the browser's
preference; construct it during client setup, not during server rendering. Native
applications can supply their AccessibilityInfo-backed preference store using the
same `current/subscribe` contract. Disposal removes that one subscription.

Native motion uses the registered `NativeHostAdapter.patch` pathway and JS frame
callbacks. It is functional with declared React Native hosts that support those
properties, but does not claim UI-thread animation, Reanimated integration or
certification for every RN version. Non-finite timestamps, easing results and
unrepresentable spring values are diagnosed and cancel the transition rather than
leaving a frame loop running. The clock controls scheduling only;
all style writes still go through Toned's writer.

## One clock

A `MotionClock` (`now`, `request`, `cancel`) is the frame scheduler and the
millisecond time base. Pass one clock to every motion in a tree, so a test, a
replay or Weft's UI runner steps all of it at once:

```ts
import { attachMotion, createTestClock } from '@toned/core/motion'

const clock = createTestClock() // 16 ms frames from time 0
attachMotion(host, fade, { clock })
attachMotion(other, fade, { clock })
clock.advance(100) // delivers each frame up to 100 ms; nothing sleeps
clock.frame() // one more frame
clock.pending // callbacks waiting for the next frame
```

`frameClock` is the browser default (`requestAnimationFrame` and
`performance.now()`). A renderer-specific clock must keep `now` and its frame
timestamps in the same millisecond base, return cancellable handles and deliver
callbacks asynchronously. React shares a clock through `MotionClockProvider` from
`@toned/react/motion`. A Weft run's deadlines read the same `clock.now()`, so after
`clock.advance(ms)` the runner's `tick(clock.now())` sees the same time as the
motion. The per-motion `frames` option is still accepted as that one motion's
clock, and it takes precedence over the context clock. New code passes `clock`.

## Transitions keyed by declared state

`defineMotion(system, spec)` declares motion against a system, so its transitions
can be keyed by the same declared states that style a part:

```ts
import { defineMotion } from '@toned/core/motion'

export const panel = defineMotion(ui, {
  properties: ['opacity', 'translateY', 'backgroundColor'],
  transition: { type: 'timing', duration: 150 },
  states: {
    ':open': { type: 'spring', stiffness: 300, damping: 30 },
    [ui.q.all(ui.q.state('open'), ui.q.state('saving'))]: {
      type: 'timing',
      duration: 600,
    },
  },
})
```

Keys are declared states, built-in states (`':hover'`, `':active'`, `':focus'`,
`':focus-within'`, `':focus-visible'`), or `q.all`, `q.any` and `q.not` of them,
written as in a stylesheet. An unknown state is a type error that names the
declared states, and the same check runs when `defineMotion` is called. When a
committed target changes, motion reads the active states, and the last entry
that matches picks the transition. `transition` is used when none matches. List
compound keys after the states they combine. A state change that changes no
motion property starts nothing.

Active states come from:

- **web:** the host matches each state's declared selector (`element.matches`).
  Attribute changes on the host itself are observed, so one `data-state` toggle
  starts the transition without a Toned write. States set elsewhere, such as on
  an ancestor, are read at the next Toned output.
- **native:** the host adapter's `readState`, followed through `subscribeState`.
  A host without `readState` is diagnosed.
- **a states source**, `attachMotion(host, panel, { states })`, where `states` is
  `{ current(): Iterable<string>, subscribe(listener) }`. A Weft binding passes its
  run's open waits here, so the protocol state that styles a part also drives its
  motion.

A system whose only targets are static (`targets: ['email']`, `['pdf']`) has no
host to animate. `defineMotion` is then a type error, and it also throws, naming
the fix: show the end state with a variant. Passing `states` straight to
`attachMotion` without `defineMotion` is a type error too, because no system is
there to check the names.

## System animations on native

A system animation (`defineAnimations`, see the core README) is CSS keyframes on
the web. On native the renderer removes the animation tokens' CSS fields and
hands the part's animation to the motion player:

```ts
import {
  animationOf,
  attachAnimation,
  createTestClock,
} from '@toned/core/motion'

const props = renderer.resolve(sheet).Dot // createNativeRenderer
const player = attachAnimation(host, animationOf(props)!, {
  clock,
  reducedMotion: preference, // a boolean or a ReducedMotionSource
})
player.dispose()
```

`animationOf` returns the keyframes and the part's resolved timing: the
animation's own, overridden by the part's `duration`, `delay` and `easing`
tokens. The player follows CSS semantics where native can: the easing applies
per keyframe segment and reverses on a reversed iteration, a property a keyframe
leaves out takes the committed value at the ends (opacity rests at 1), and
`fillMode` decides what shows before the delay and after the end. Easing is
`linear`, a CSS keyword or `cubic-bezier()`; `steps()` is refused. Colours
interpolate in premultiplied Oklab, as transitions do, so a midpoint can differ
slightly from the browser's sRGB one.

Keyframes on native use the vocabulary above (`opacity`, lengths, colours,
`translateX`/`translateY`/`rotate`/`scale`/`scaleX`/`scaleY`); in a system that
targets native, any other keyframe property is a type error, and the player
diagnoses one at attach. The same keyframes compile to the CSS individual
transforms on the web.

Keyframes only the web can play (a 3D `transform`, a `clip-path`) take a
native fallback in the definition: `native: { keyframes }`, in the native
vocabulary, with the animation's own timing and reduced-motion mode. Native
plays and rests on the fallback; the web never reads it. In a system that
targets native the fallback is type-checked instead of the web keyframes, and
`defineAnimations` refuses a fallback property native cannot animate.

```ts
roll: {
  keyframes: { from: { opacity: 0, transform: 'perspective(400px) rotateX(-70deg)' } },
  native: { keyframes: { from: { opacity: 0, translateY: 6 } } },
  duration: 420,
  reducedMotion: 'end',
}
```

Keyframes native has no equivalent for (an SVG stroke running round its path)
declare `native: 'rest'`: native plays nothing and the part shows its own style,
as a resting reduced-motion mode does; the web plays the keyframes as written.
A shape part (`$kind: 'shape'`) plays its animation on the web only, since its
SVG element is styled through props and has no host for the player to write.

Under reduced motion a resting mode (`'none'`, `'end'`, `{ at }`) writes its
static frame and schedules nothing; `'keep'` keeps playing. Turning the
preference off starts the animation again. A renderer that knows the preference
up front can render the frame directly:
`createNativeRenderer(system, { tokens, reducedMotion: true })` resolves each
resting part to its frame and leaves only `'keep'` parts to play.

The player runs on the JS thread through the host adapter's `patch`, like
transitions; it does not claim UI-thread animation. A host has one motion
controller: an animation or a transition, so a part that plays a system
animation cannot also take `useMotion`. `pause()` and `resume()` hold and
release the current frame; `animationPlayState: 'paused'` (in `$style`) pauses
the player the binding attaches.

`@toned/react` attaches the player itself: a native part whose resolved style
names a system animation plays it once the host commits, on the config's
`motion: { clock, reducedMotion }` (the frame clock and motion welcome by
default). A re-render that keeps the animation and its timing keeps it playing;
a change starts the new one, and unmounting disposes it after the commit.

A part's `$dynamic` may set `animationDelay` and `animationDuration` for one
instance, as a number of milliseconds or a CSS time, which is how a list
staggers its entrances:

```tsx
<S.Row $dynamic={{ animationDelay: 60 + Math.min(i, 6) * 70 }} />
```

On the web the number is written as CSS time (`'130ms'`); on native it retimes
that instance's player and the host never receives the field.
