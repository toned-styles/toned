# `@toned/systems`

Optional reusable token vocabularies built on `@toned/core`. The package has no
root entry: import the base vocabulary through `@toned/systems/base`.

```ts
import { stylesheet } from '@toned/systems/base'

export const cardStyles = stylesheet({
  Card: { $kind: 'view', bgColor: 'elevated', padding: 3 },
  Title: { $kind: 'text', typography: 'heading-3' },
})
```

The base system keeps its established token names and spacing semantics for
existing applications. Its `typo` values use an underscore spelling
(`heading_3`); the `typography` values use kebab-case (`heading-3`). These are
distinct tokens; Toned does not normalize one spelling into the other.

Dimension tokens (`width`, `height`, and their minimum/maximum forms) treat
numbers as base-relative spacing steps and names as `space_<name>` aliases.
CSS lengths, percentages and expressions such as `2.25rem`, `50%` and
`calc(100% - 2rem)` pass through as dimensions. Native rendering accepts its
supported numeric/percentage values and explicitly rejects CSS-only units and
expressions; a web length is never silently converted into a missing alias.

The exported `system` is the raw token dictionary, alongside `stylesheet` and
`t`, the lightweight token-to-style helper. Applications that need their own
namespace, conditions, typed themes or authoritative build manifest should keep
the full object returned by `defineSystem`, as shown in the
[core guide](../toned-core/README.md). New UI code should use named stylesheet
parts and explicit React bindings for mounted component state; `t()` does not
subscribe to providers or React context.

`@toned/systems/defineCssToken` is a compatibility helper for CSS-oriented token
vocabularies; portable systems should use semantic resolvers and explicit backend
capability checks.

## `@toned/systems/site`

`defineSiteSystem(brand)` builds a complete web system for a marketing site
from one brand object. The brand states only what is its own; layout, flex,
inset, z-index, opacity, cursor, object-fit, aspect ratio, quarter-rem spacing,
colour alpha, hairline borders (`borderWidth`, `borderTopWidth`,
`borderBottomWidth`), `weight`, `italic`, transitions, a `placeholder` bridge
and a compositor-layer hint come with it.

```ts
import { defineAnimations } from '@toned/core'
import { defineSiteSystem, fluid, glass } from '@toned/systems/site'

export const site = defineSiteSystem({
  id: 'my-site',
  colors: ['paper', 'ink', 'line', 'signal'],
  fonts: ['sans', 'display'],
  type: {
    hero: { fontFamily: 'var(--font-display)', fontSize: fluid(2.75, 6.5) },
    body: { fontFamily: 'var(--font-sans)', fontSize: '1.0625rem' },
  },
  radii: { sm: '0.5rem', lg: '1.25rem' },
  shadows: { card: '0 8px 24px -12px rgb(30 27 25 / 0.14)' },
  materials: { glass: glass({ fill: 'paper', alpha: 72, blur: 18 }) },
  widths: { text: '40rem', content: '80rem' },
  fluid: { section: fluid(5.5, 9.5), gutter: fluid(1.25, 2.5) },
  grids: { lead: 'minmax(0, 5fr) minmax(0, 7fr)' },
  ease: 'cubic-bezier(0.2, 0.7, 0.1, 1)',
  durations: { fast: 160, base: 320, slow: 640 },
  animations: defineAnimations({/* … */}),
})
```

| Token                                                         | Values                                                                                        |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `bgColor`, `textColor`, `borderColor`, `svgFill`, `svgStroke` | a brand colour, or a colour with any alpha (`'ink/12'`)                                       |
| spacing (`padding*`, `gap`, sizes)                            | quarter-rem steps (`6` is `1.5rem`), a `fluid` step name, `'auto'`, `'100%'`                  |
| `typeRole`, `radius`, `elevation`, `material`, `contentWidth` | the brand's names (`radius` adds `none` and `full`; `elevation` adds `none`)                  |
| `gridCols`                                                    | `1`–`6` or `12` equal columns, or a named template                                            |
| `transition`                                                  | `colors`, `opacity`, `transform`, `shadow`, `all`, optionally `/<duration>` (`'colors/slow'`) |
| `layer`                                                       | `'own'`: a separate compositor layer for an overlay such as film grain                        |

`fluid(min, max)` grows from `min` rem at a 360px viewport to `max` rem at
1440px. Colours and fonts are custom properties the site sets itself
(`--color-<name>`, `--font-<name>`); the system declares them as external
variables. Media conditions default to `sm`, `md`, `lg`, `xl` and `can-hover`,
and states to the common aria and structural selectors; `media` and `states`
in the brand add to or replace them.

A brand may also declare `contexts` and `variables`:

```ts
contexts: {
  js: { root: '[data-js]' }, // '@within js': the no-JS gate
  hero: { states: ['in'] },  // '@within hero:in': a section's state for the parts inside it
},
states: { in: '[data-in]' },
variables: ['--p', '--i'],   // written by the page's scripts or markup
```

A declared variable keeps its name in the generated CSS, so a sheet can read
it in `$style` (`opacity: 'calc(1 - var(--p) * 1.6)'`). Pseudo-elements other
than decoration are bridges: `placeholder` (colour), `scrollbar` and
`details-marker` (display). Decoration that a design draws with an empty
`::before` or `::after` is an `aria-hidden` part, which keeps every token.

### Sketch values to tokens (`@toned/systems/site/sketch`)

`sitePalette(brand, variables)` collects a brand's values: colours from `--color-<name>` in
`variables` (in a browser, the root's computed style), quarter-rem steps and fluid sizes, radii,
shadows and durations. `sketchToTokens(palette, css)` maps raw CSS to site tokens with
`@toned/core/nearest`:

```ts
sketchToTokens(palette, {
  backgroundColor: 'rgba(30,27,25,.12)',
  paddingInline: '25px',
})
// style: { bgColor: 'ink/12', paddingX: 6 }
// unresolved: {}  (raw CSS kept: outside tolerance, unmeasurable or with no token)
// drift: one entry per property, with the token, distance and whether it was used
```
