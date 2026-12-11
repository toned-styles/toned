/**
 * The web host: binds a behaviour to markup already on the page.
 *
 * The server renders every part with `data-part="<behaviour>.<Part>"` and the
 * content a reader needs without JavaScript. `attach` finds those parts under
 * a root, writes the behaviour's starting state over them, and maps clicks,
 * keys, focus, pointer, animation, visibility and intersection to the
 * kernel's intents and holds. `detach` releases all of it.
 *
 * `attach` and `bind` carry every host feature. A page that weighs its
 * script builds a host from only the features it uses with `createHost`.
 *
 * @module web
 */
import {
  clock,
  createHost,
  holds,
  intersection,
  pointer,
  roving,
  swipe,
} from './host.ts'

export {
  clock,
  createHost,
  holds,
  intersection,
  needsOf,
  pointer,
  roving,
  swipe,
  type Attached,
  type Bound,
  type Host,
  type HostClock,
  type HostContext,
  type HostFeature,
  type HostNeed,
  type WebEnvironment,
} from './host.ts'
export { toAttributes } from './attributes.ts'

const full = /* @__PURE__ */ createHost(
  pointer,
  roving,
  holds,
  swipe,
  intersection,
  clock,
)

export const attach: (typeof full)['attach'] = full.attach
export const bind: (typeof full)['bind'] = full.bind
