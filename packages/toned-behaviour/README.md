# @toned/behaviour

Headless behaviours for toned parts. A behaviour holds a component's state, gives each part its role, ARIA state,
relations and tab stop, and turns clicks, keys, focus, animation, visibility and scrolling into intents. It writes
behaviour states such as `data-current` and `data-held`, which a toned system declares as states, so parts style and
animate from them.

The page works before any script runs. The server renders every part with `data-part="<behaviour>.<Part>"` and the
content a reader needs. The web host binds to that markup when it loads.

## Define

```ts
import { defineBehaviour } from '@toned/behaviour'

export const disclosure = defineBehaviour({
  name: 'disclosure',
  options: { open: false },
  init: (options) => ({ open: options.open }),
  intents: {
    activate: (state) => ({ open: !state.open }),
  },
  parts: {
    Trigger: {
      role: 'button',
      controls: 'Panel',
      aria: (state) => ({ expanded: state.open }),
      on: { activate: 'activate' },
    },
    Panel: {
      states: (state) => ({ open: state.open }),
      hidden: (state) => !state.open,
    },
  },
})
```

| Field     | Meaning                                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------------------------- |
| `options` | Defaults an instance can override                                                                                          |
| `init`    | The starting state from the options                                                                                        |
| `intents` | Pure reducers `(state, { item, options, count }) => state`                                                                 |
| `parts`   | Each part's `role`, `aria`, `states`, `hidden`, relations, `focus`, the events it maps to intents and the holds it watches |
| `holds`   | What pauses a timed behaviour: `hover`, `focus`, `hidden`, `offscreen`, `reduced-motion`                                   |
| `advance` | The intent time runs: every `every` milliseconds, or when a part event (`on`) fires on the current item                    |

An item part (`item: true`) is one part per item. Its relations name the same item of the other part, and its ids are
`<id>-<Part>-<item>`.

Part events are `activate`, `focus`, `enter`, `leave`, `animationend`, `visible`, `swipe-left` and `swipe-right`. A
part's `states`, `aria` and `hidden` get `(state, item, options, { held })`, so any part can show that time is paused.

By default the host watches hover, focus and leaving the screen on the root. A part with `holds: ['hover', 'focus']`
takes over as the source for those reasons: a slideshow can pause while the pointer is over its caption card, not over
the whole section.

ARIA states come from a closed set (`selected`, `checked`, `expanded`, `disabled`, `busy`, `invalid`, `pressed`,
`current`), so every host can map each one.

A part that takes focus imports its helper from `@toned/behaviour`: `rovingFocus({ orientation })` gives one item the
tab stop (the last focused, else the selected, checked, pressed or current one, else the first) and the arrows that move
it, and `focusable` makes the part a tab stop. A behaviour with no focusable part carries none of that code.

The kernel gives each part its semantics: role, ARIA, relations, states, `hidden` and tab stop. Writing them is the
host's job, so the web attribute mapping (`toAttributes`) lives in `@toned/behaviour/web`, and a native host maps the
same semantics to its own accessibility props.

## Shipped behaviours

`@toned/behaviour/families`: `disclosure`, `tabs`, `radioGroup`, `toggleGroup`, `carousel` and `reveal`.

A `carousel` advances when the current dot's fill animation ends, so CSS owns the duration, and a paused animation
pauses the carousel. Set `every` to advance on the motion clock instead. Hover, focus, a hidden page, being off screen
and reduced motion hold it, and its root carries `data-held` while held.

A `reveal` gives each item `data-in` the first time it scrolls into view. Without `IntersectionObserver`, every item is
in at once, so nothing stays hidden.

## Style from behaviour states

```ts
import { behaviourStates } from '@toned/behaviour'

const system = defineSystem({
  id: 'site',
  tokens,
  conditions: { states: behaviourStates },
})
```

`current`, `was`, `done`, `open`, `in` and `held` are then states like any other: `':current': { … }` on a slide, or
`'Root:held': { … }` on a dot that pauses its fill. `statesOf(behaviour)` lists the states a behaviour writes.

## Web host

```ts
import { attach } from '@toned/behaviour/web'

const bound = attach(carousel, document.getElementById('hero'), { every: 0 })
bound.detach()
```

`attach` binds the parts under a root and skips a nested root of the same behaviour (`data-behaviour`). It writes ARIA,
`data-*` states, `hidden` and `tabindex`, and removes the ones a later state no longer writes. Arrow keys move a roving
tab stop, with Home and End and right-to-left handled. Pass `{ clock }` to drive time from a toned motion clock (a test
clock in tests), or `{ IntersectionObserver: null }` for a host without one. `{ visible: { rootMargin } }` sets how far
into view a `visible` part must come, and `{ offscreen: { threshold } }` how much of the offscreen source must show for
time to run. Under reduced motion every `visible` part counts as seen at once. A touch swipe further than 50 px, and
mostly sideways, fires `swipe-left` or `swipe-right` on the part it started in. `bind(instance, root)` binds an instance
you already made.

`attach` and `bind` carry every host feature. A page that weighs its script builds a host from only the features its
behaviours use:

```ts
import { createHost, intersection } from '@toned/behaviour/web'

const { attach } = createHost(intersection)
attach(reveal, list, {}, { visible: { rootMargin: '0px 0px -12% 0px' } })
```

The features are `pointer` (clicks, animation ends, pointer enter and leave), `roving` (arrow keys and the tab stop),
`holds` (hover, focus, a hidden tab, reduced motion), `swipe`, `intersection` (`visible` parts and the offscreen hold) and
`clock` (a timed advance). A host given too few refuses the behaviour, naming the missing features.

Author checks (a definition's unknown intents and holds, a missing host feature, an unknown part) run in development and
fold away in a production build: the package's `#dev` import resolves to `false` under the `production` condition, which
Vite and rolldown set for a production build.

## React

```tsx
import { useBehaviour } from '@toned/behaviour/react'

function Plans() {
  const b = useBehaviour(tabs, { id: 'plans' })
  return (
    <div {...b.root}>
      <div {...b.props('List')}>
        <button {...b.props('Tab', 0)}>Monthly</button>
        <button {...b.props('Tab', 1)}>Yearly</button>
      </div>
      <p {...b.props('Panel', 0)}>£19</p>
      <p {...b.props('Panel', 1)}>£190</p>
    </div>
  )
}
```

The server render writes the same attributes the web host writes. On mount the host binds the same instance and owns
every listener, observer and frame; React renders from its state. Options are read once.

## Kernel

`createBehaviour(behaviour, options)` makes a store with no DOM, React or timers. A native host reads
`semantics(part, item)`, calls `trigger(part, event, item)`, `hold` and `release`, and drives `elapse(ms)` from a
clock.

## Contracts

`@toned/behaviour/contracts`:

- `checkBehaviour(behaviour)` reports relations to missing parts, or to item parts from a part that is not an item. It
  also reports roving tab stops outside a list or on a role the keymap does not cover, and advance intents mapped
  around the holds. It also checks that time changes nothing while held.
- `checkIntents(behaviour, cases)` replays intents and compares the state each case ends in.

## Collection helpers

`@toned/behaviour/collection` holds the roving, selection and typeahead decisions ported from
[UI SDK](https://github.com/vercel-labs/ui) under the Apache License 2.0 (see `collection/LICENSE-ui-sdk`).
