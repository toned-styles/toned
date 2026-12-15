/**
 * Token-related type definitions.
 *
 * @module types/tokens
 */
import type { LayoutContext, LogicalLength } from '../core/values.ts'
import type { MotionProperty } from '../motion/channels.ts'
import type { TonedTypeRegistry } from '../registry.ts'
import type { Contexts } from '../system/contexts.ts'
import type { StateDeclaration } from '../system/states.ts'
import type { DeclaredWidths } from '../system/widths.ts'
import type { MediaCondition } from '../utils/media-query.ts'
import type { Platform } from './config.ts'
import type { TonedError } from './errors.ts'
import type { StyleOf, StyleValue } from './targets.ts'

/**
 * Token values object - maps token names to their resolved values.
 * Used by resolve functions to access the design token values.
 *
 * @example
 * ```ts
 * const tokens: Tokens = {
 *   colors: { primary: '#007bff', secondary: '#6c757d' },
 *   spacing: { sm: 4, md: 8, lg: 16 }
 * }
 * ```
 */
// oxlint-disable-next-line typescript/no-explicit-any -- tokens are dynamically typed based on user configuration
export type Tokens = Record<string, any>

/**
 * Context passed to a token's `resolve` as its third argument, so a token can
 * resolve differently per platform where CSS and native genuinely diverge
 * (`elevation` → box-shadow on web, shadow* props on native; also gradients,
 * backdrop-filter, ::selection). Optional and additive — a two-arg resolver is
 * unaffected.
 *
 * `platform` is always set when a context is passed: it is `Config.platform`
 * when a binding set one, and defaults to `'web'` otherwise — the SAME value
 * static CSS generation uses (`generate.ts` resolves with `'web'`). So the
 * convention a token follows is **branch on `'native'`**; `'web'` is the
 * baseline both the inline and the generated paths agree on.
 */
export type ResolveContext = {
  platform: Platform
  /** Internal descriptor lowering policy; legacy keeps authored shorthands. */
  canonicalFields?: boolean
} & LayoutContext

/**
 * Token configuration - defines possible values and how to resolve them to styles.
 *
 * @template Values - Tuple of allowed values (use `as const` for literal types)
 * @template Result - The CSS properties object returned by resolve
 *
 * @example
 * ```ts
 * const bgColor: TokenConfig<['primary', 'secondary'], { backgroundColor: string }> = {
 *   values: ['primary', 'secondary'],
 *   resolve: (value, tokens) => ({ backgroundColor: tokens.colors[value] })
 * }
 * ```
 */
export type TokenConfig<Values extends readonly unknown[], Result> = {
  /** Exact emitted field footprint when it is independent of the value. */
  properties?: readonly string[]
  /** Explicit dynamic input channel; boxed sentinel values remain legacy aliases. */
  dynamic?: 'number' | 'string'
  values: Values
  resolve: (
    value: Values[number],
    tokens: Tokens,
    ctx?: ResolveContext,
  ) => Result
  /**
   * CSS properties in `resolve`'s result that carry this token's colour.
   * Declaring it enables the alpha modifier — `bgColor: 'primary/90'` — see
   * `utils/alpha.ts` for the whole mechanism.
   */
  alphaChannel?: readonly string[]
  /** Alpha percentages that get a static atomic class (default: 5…95 by 5).
   * Off-scale values still work via an inline parameter custom property. */
  alphaSteps?: readonly number[]
  /** Element types this token applies to — see `TokenTypeConfig`. */
  $types?: readonly ElementType[]
  /** Inheritable on a View — see `TokenTypeConfig.inherit`. */
  inherit?: boolean
  /**
   * PSEUDO-ELEMENT rules attached to a value's atomic class, emitted by
   * `generate()` as `.<token>_<value><pseudo> { … }`. The one sanctioned
   * pseudo-element channel — for vendor surfaces that cannot be real elements
   * (scrollbars, ::file-selector-button). Web-only by construction: the rules
   * exist only in the generated css, so a native binding sees the class name
   * and nothing else. Requires enumerated (unboxed) values.
   */
  pseudoRules?: (
    value: Values[number],
    tokens: Tokens,
  ) => Record<string, Record<string, string | number>> | undefined
}

/**
 * A token config of any value set and result. `resolve` and `pseudoRules`
 * take `Values[number]` in parameter position, so a concrete config only
 * matches an `any` instantiation.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- the only escape from TokenConfig's contravariance in Values
export type AnyTokenConfig = TokenConfig<any, any>

/** The extra shape `defineToken` preserves so `TokenStyle` can widen values. */
export type TokenAlphaConfig = {
  alphaChannel?: readonly string[]
  alphaSteps?: readonly number[]
}

/**
 * The element kinds a stylesheet part can declare via `$kind` (legacy `$$type`). Each maps
 * to a host primitive through the config's `resolveElement` (View/Text/Image/
 * Pressable in an RN-vocabulary host; div/span/img/button on the bare web).
 * For token typing, `pressable` is a view that presses: every view token is
 * legal on it without tokens having to name both. A `shape` is an SVG shape
 * (react-native-svg's Path, Circle, Line, Rect, G and their Animated
 * versions, or an SVG element on the web): it has no default host, so it is
 * rendered `as` one, takes its paint (`fill`, `stroke`, `strokeWidth`,
 * `strokeDasharray`…) in `$style`, and is styled through its props.
 */
export type ElementType = 'view' | 'text' | 'image' | 'pressable' | 'shape'

/**
 * The extra shape `defineToken` preserves so element `$kind` declarations can
 * constrain a token: a token declaring `$types: ['text']` is OFFERED (and
 * allowed) only on elements whose `$kind` is 'text' — which is how a
 * stylesheet stays React-Native-compliant, where text styling exists only on
 * Text. A token without `$types` is allowed everywhere. Descriptor systems
 * default an element's kind to `view`; in a legacy system an element without
 * a kind accepts everything (untyped elements opt out of enforcement).
 */
export type TokenTypeConfig = {
  $types?: readonly ElementType[]
  /**
   * The principled third $types state. A token declaring `$types: ['text']` is
   * normally an ERROR on a view; marked `inherit: true` it becomes LEGAL on a
   * view too — carried there as an inheritable value rather than a direct style.
   * The web/native split falls out of the binding, not the stylesheet: the same
   * declaration is CSS inheritance on web (the token emits its property on the
   * div, which descendants inherit) and a Text context default on native.
   */
  inherit?: boolean
}

/** `responsiveTokens`: token → the conditions it emits atoms for (canonical),
 *  or the legacy list of tokens that emit atoms under every condition. */
export type ResponsiveTokens =
  | readonly string[]
  | Readonly<Record<string, readonly string[]>>

/**
 * Breakpoints configuration wrapper.
 * Use `__breakpoints` to define responsive breakpoints.
 *
 * @example
 * ```ts
 * const breakpoints: Breakpoints<{ sm: 640, md: 768, lg: 1024 }> = {
 *   __breakpoints: { sm: 640, md: 768, lg: 1024 }
 * }
 * ```
 */
export type Breakpoints<O extends Record<string, number | string>> = {
  __breakpoints: O
}

/**
 * Named size containers — the element-scoped analogue of breakpoints. Each
 * container names its steps (a number is pixels; a string length passes
 * through). An element declares itself a container root (on the web, via a
 * token resolving to `container-type`/`container-name`; on native, the
 * binding measures it), and any descendant element styles against a step with
 * an `'@<name>/<step>'` key — compiled to an `@container`-toggled var chain
 * on the web, resolved at runtime against the nearest measured ancestor on
 * native.
 */
export type Containers = Record<
  string,
  Record<string, number | string | LogicalLength>
>

/**
 * One animation's keyframes: step ('from' | 'to' | '50%') to raw CSS
 * properties. Raw on purpose — keyframes are enumerated, system-compiled
 * artifacts (like the tokens), and a var() reference in a value still resolves
 * against the token custom properties at play time (which is also how a
 * per-instance parameter enters a shared keyframes body:
 * `transform: 'translateX(var(--enter-x, 0))'`).
 */
export type AnimationKeyframes = Record<string, Record<string, string | number>>

/** Trims spaces around one keyframe selector of a comma list. */
type TrimOffset<S extends string> = S extends ` ${infer R}`
  ? TrimOffset<R>
  : S extends `${infer R} `
    ? TrimOffset<R>
    : S
type SplitOffsets<S extends string> = S extends `${infer A},${infer B}`
  ? TrimOffset<A> | SplitOffsets<B>
  : TrimOffset<S>
type CanonicalOffset<S extends string> = S extends 'from'
  ? '0%'
  : S extends 'to'
    ? '100%'
    : S

/**
 * The offsets an animation's keyframes declare, as percentages: `from` is
 * `0%`, `to` is `100%`, and `'0%, 100%'` is both.
 */
export type AnimationKeyframeOffset<K> = CanonicalOffset<
  SplitOffsets<keyof K & string>
>

/**
 * What reduced motion does with an animation:
 * - `'none'`: stop; the element shows its own style;
 * - `'end'`: rest on the frame its last iteration finishes on;
 * - `{ at: '<offset>%' }`: rest on that keyframe offset, read from the
 *   keyframes (never a hand-copied value);
 * - `'keep'`: keep running (a status indicator that means something).
 */
export type ReducedMotion<K = AnimationKeyframes> =
  | 'none'
  | 'end'
  | 'keep'
  | { readonly at: AnimationKeyframeOffset<K> }

/**
 * A system animation: keyframes, the timing that compiles into the
 * animation's class (so `animation: 'pulse'` is self-contained), and what
 * reduced motion does with it, which every animation must say. Every timing
 * field maps to its CSS property; a part can override duration, easing and
 * delay with the tokens `defineAnimations` returns.
 */
export type AnimationDefinition<K = AnimationKeyframes> = {
  keyframes: K
  /** animation-duration — a number is milliseconds. */
  duration?: number | string
  /** animation-timing-function. */
  easing?: string
  /** animation-delay — a number is milliseconds. */
  delay?: number | string
  /** animation-iteration-count. */
  iterations?: number | 'infinite'
  /** animation-direction. */
  direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse'
  /** animation-fill-mode. */
  fillMode?: 'none' | 'forwards' | 'backwards' | 'both'
  /**
   * animation-timeline: `'scroll(root)'`, `'view()'` or a named timeline.
   * An animation on a scroll or view timeline plays as the page scrolls; its
   * keyframes are emitted only under `@supports (animation-timeline:
   * scroll())`, so a browser without scroll timelines shows the element still
   * rather than at its last frame.
   */
  timeline?: string
  /** animation-range, for an animation with a timeline: `'0 70svh'`. */
  range?: string
  /** What reduced motion does with it; required. See {@link ReducedMotion}. */
  reducedMotion: ReducedMotion<NoInfer<K>>
  /**
   * What native plays instead, for keyframes only the web can play (a 3D
   * transform, a clip-path): keyframes in the native motion vocabulary,
   * with the same timing and reduced-motion mode. The web never reads it.
   * `'rest'` is for keyframes native has no equivalent for (an SVG stroke
   * running round its path): native plays nothing and shows the part's own
   * style, as a resting reduced-motion mode does.
   */
  native?: { keyframes: AnimationKeyframes } | 'rest'
}

/**
 * The bare keyframes record a system declaration may still carry (a system
 * built without `defineAnimations`); it has no reduced-motion behaviour, so
 * `defineAnimations` refuses it.
 */
export type AnimationInput = AnimationKeyframes | AnimationDefinition

/**
 * What a system that declares animations makes of the raw CSS animation
 * spellings in `$style`: one spelling per intent, the token.
 */
export type RawAnimationStyle = {
  animationName?: TonedError<"Toned: this system declares its animations; write the animation token (animation: '<name>', or animation: 'none' to stop) instead of a raw animationName">
  animation?: TonedError<"Toned: this system declares its animations; write the animation token (animation: '<name>' with duration, easing and delay beside it, or animation: 'none' to stop) instead of the animation shorthand">
}

/** `RawAnimationStyle` where the system declares animations. */
type AnimationStyleCheck<S> = [S] extends [
  { readonly animations: infer A extends Record<string, unknown> },
]
  ? string extends keyof A
    ? unknown
    : RawAnimationStyle
  : unknown

/** A keyframe property a native target cannot animate. */
export type NativeKeyframeError<P extends string> =
  TonedError<`Toned: keyframe property '${P}' cannot animate on native, and this system targets native; animate opacity, a length, a colour or translateX/translateY/rotate/scale, or keep the animation in a web-only system`>

/**
 * A system rendered on native plays its animations through
 * `@toned/core/motion`, which animates the portable motion vocabulary only:
 * every other keyframe property is a type error naming it.
 */
export type NativeAnimations<A> = {
  [N in keyof A]: A[N] extends { native: 'rest' }
    ? A[N]
    : A[N] extends { native: { keyframes: infer F } }
      ? Omit<A[N], 'native'> & { native: { keyframes: NativeKeyframes<F> } }
      : A[N] extends { keyframes: infer K }
        ? Omit<A[N], 'keyframes'> & { keyframes: NativeKeyframes<K> }
        : A[N]
}

/**
 * Keyframes native plays: each property in the motion vocabulary. An
 * animation with a `native` fallback is checked there instead.
 */
type NativeKeyframes<K> = {
  [O in keyof K]: {
    // Written out rather than through NativeKeyframeError, so the
    // compiler prints the message instead of the alias name.
    [P in keyof K[O]]: P extends MotionProperty
      ? K[O][P]
      : TonedError<`Toned: keyframe property '${P & string}' cannot animate on native, and this system targets native; animate opacity, a length, a colour or translateX/translateY/rotate/scale, declare native: { keyframes } for native to play instead or native: 'rest' for native to show the part's own style, or keep the animation in a web-only system`>
  }
}

/**
 * A bridge: styling for a target CSS alone cannot reach from the element's
 * own style attribute — a pseudo-element (`::placeholder`) or a descendant
 * (` svg`). The system css emits ONE static rule per bridge reading parameter
 * custom properties (`--toned-b-<bridge>-<prop>`), plus a boundary reset on
 * `._` so a parameter never leaks across component boundaries; tokens then
 * just resolve to those parameters. On platforms without CSS the same
 * parameters surface as element PROPS through the binding's `bridgeProps`
 * mapping (placeholderTextColor et al).
 */
export type BridgeConfig = {
  /** Starts with ':' → a pseudo element of the setting element only (a
   * token value's class, or the `toned-b-<bridge>-<prop>` marker a part
   * writing `$bridge` carries: `.toned-b-placeholder-color::placeholder`);
   * otherwise a descendant selector suffix on the setter's class. */
  selector: string
  /** The CSS properties the bridge rule reads, camelCase. */
  properties: readonly string[]
}

/** Narrow an input to its two halves. */
export const isAnimationDefinition = (
  a: AnimationInput,
): a is AnimationDefinition =>
  'keyframes' in a &&
  typeof a.keyframes === 'object' &&
  !Array.isArray(a.keyframes)

/**
 * Token style declaration - the complete system definition.
 * Maps token names to their configurations, with optional breakpoints.
 */
export type TokenStyleDeclaration = {
  layoutContext?: LayoutContext
  externalCssVariables?: readonly string[]
  [key: string]:
    | AnyTokenConfig
    // oxlint-disable-next-line typescript/no-explicit-any -- matches `breakpoints` below, which keeps the key set open
    | Breakpoints<any>
    | Record<string, AnimationInput>
    | Record<string, BridgeConfig>
    | Record<string, StateDeclaration>
    | Contexts
    | Record<string, number | LogicalLength | MediaCondition>
    | Containers
    | ResponsiveTokens
    | DeclaredWidths
    | number
    | undefined
  // oxlint-disable-next-line typescript/no-explicit-any -- an open key set; a precise Record breaks breakpoint-key indexing on generic sheets (TS2536 under TS 6)
  breakpoints?: Breakpoints<any>
  media?: Record<string, number | LogicalLength | MediaCondition>
  /** Named animations compiled with the system css — see `defineAnimations`. */
  animations?: Record<string, AnimationInput>
  /** Bridge declarations compiled with the system css — see `BridgeConfig`. */
  bridges?: Record<string, BridgeConfig>
  /**
   * Static state selectors — the attribute/pseudo analogue of breakpoints.
   * A `states: { open: "[data-state='open']" }` declaration lets a stylesheet
   * write `':open': { bgColor: 'accent' }`, compiled to the same self-scoped
   * custom-property toggle machinery as `:hover` (no runtime). Declared states
   * sit OUTERMOST in the cascade — a `data-state` paint beats `:hover`, which
   * is what a radix component's "on"/"open" state must do. Alias → selector;
   * the selector is applied to the element (`._<selector>`).
   */
  states?: Record<string, StateDeclaration>
  /** Context markers — see system/contexts.ts. */
  contexts?: Contexts
  /**
   * Tokens whose breakpoint overrides compile to RESPONSIVE ATOMIC CLASSES
   * instead of inline var-fallback chains. A chain rides the element's style
   * attribute and beats every stylesheet rule — the right winner for state
   * styling, the wrong one for a responsive default a call site's own utility
   * class must keep overriding. For a token named here, an enumerated value
   * under an `'@bp'` key resolves to the class `@bp:token_value`, which
   * `generate()` emits under the breakpoint's media condition, in the same
   * layer as (and after) the resting atomics — so it beats the resting value
   * by order at equal specificity and still loses to the caller's utilities.
   * Non-enumerated values (boxed-primitive escapes) keep the chain.
   *
   * Canonical form: a record naming the conditions each token responds to,
   * `{ maxW: ['md', 'lg'] }`. Only those pairs emit atoms, and a sheet setting
   * the token directly under another named condition is a type error (and a
   * resolve error where types cannot see it). The legacy list, `['maxW']`,
   * emits the token under every declared condition. See system/responsive.ts.
   */
  responsiveTokens?: ResponsiveTokens
  /** Named size containers and their steps — see `Containers`. */
  containers?: Containers
  /**
   * px per numeric unit — the universal spacing scale's base (default 4, the
   * same `--base` numeric tokens multiply). Container condition NUMBERS ride
   * it, so `min(100)` is 400px exactly as `gap: 2` is 8px, on every platform.
   */
  base?: number
  /** Declared unnamed width thresholds — see `SystemOptions.widths`. */
  widths?: DeclaredWidths
}

/** Filter out 'breakpoints' key from token style keys */
export type TokenKeys<S> = Exclude<
  keyof S,
  | 'layoutContext'
  | 'media'
  | 'breakpoints'
  | 'responsiveTokens'
  | 'containers'
  | 'base'
  | 'widths'
  | 'externalCssVariables'
>

/**
 * Inline style object — what the `style` escape hatch accepts. Tuned by the
 * host through the `TonedTypeRegistry` (see ../registry.ts): unaugmented it
 * stays permissive, a platform binding's tuning module narrows it.
 */
export type InlineStyle = TonedTypeRegistry extends { inlineStyle: infer T }
  ? T
  : // oxlint-disable-next-line typescript/no-explicit-any -- the unaugmented default is permissive
    any

/**
 * Does a token apply to an element of type ET? Untyped elements (ET =
 * undefined) accept everything; tokens without `$types` apply everywhere.
 */
type TokenAllowedOn<
  C,
  ET extends ElementType | undefined,
> = ET extends ElementType
  ? Extract<C, { $types: readonly ElementType[] }> extends never
    ? true
    : Extract<C, { $types: readonly ElementType[] }> extends {
          $types: infer TS extends readonly ElementType[]
        }
      ? ET extends TS[number]
        ? true
        : // A pressable is a view that presses: view tokens are legal on it.
          ET extends 'pressable'
          ? 'view' extends TS[number]
            ? true
            : TokenInheritAllows<C, ET>
          : TokenInheritAllows<C, ET>
      : true
  : true

/**
 * Outside a token's `$types`: allowed only if the token is `inherit` AND this
 * element hosts descendants (a view or pressable) — it may carry an
 * inheritable value (CSS inheritance on web, a Text context default on
 * native).
 */
type TokenInheritAllows<C, ET extends ElementType> = C extends { inherit: true }
  ? ET extends 'view' | 'pressable'
    ? true
    : false
  : false

/**
 * Style object for a token system - maps token names to their allowed values.
 *
 * @template S - The token style declaration
 *
 * @example
 * ```ts
 * // For a system with bgColor and padding tokens:
 * const style: TokenStyle<typeof system.system> = {
 *   bgColor: 'primary',
 *   padding: 2,
 *   $style: { opacity: 0.5 }, // low-level raw style
 * }
 * ```
 */
export type TokenStyle<
  S extends TokenStyleDeclaration,
  ET extends ElementType | undefined = undefined,
  Host extends Platform | undefined = undefined,
> = TokenStyleAllowed<S, ET> &
  TokenStyleForbidden<S, ET> & {
    /** @deprecated Use $style; the compatibility spelling retains host tuning. */
    style?: InlineStyle
    /** One style object, or a list merged in order (`[a, cond && b, { … }]`):
     *  the last entry wins, falsy entries are skipped, `null` unsets. */
    $style?: StyleValue<StyleOf<S, ET, Host> & AnimationStyleCheck<S>>
    /** A declared bridge's parameters by bridge and property name
     *  (`$bridge: { placeholder: { color: 'red' } }`); core writes the
     *  `--toned-b-<bridge>-<property>` custom property the bridge reads. */
    $bridge?: BridgeStyle<S>
  }

/** The bridges a system declares, by name (`{}` when it declares none). */
export type DeclaredBridges<S> = S extends {
  readonly bridges: infer B extends Record<
    string,
    { readonly properties: readonly string[] }
  >
}
  ? B
  : {}

/** The properties bridge `N` declares. */
export type BridgeProperties<B, N> = N extends keyof B
  ? B[N] extends { readonly properties: readonly (infer P extends string)[] }
    ? P
    : never
  : never

/** A bridge parameter's value, as a style value is written. */
type BridgeValue = string | number | null

/** Any bridge and property: what an undeclared name is written against. */
type AnyBridgeStyle = {
  readonly [bridge: string]: { readonly [property: string]: BridgeValue }
}

/**
 * `$bridge`'s shape: each declared bridge, with its declared properties, for
 * completions. The open index beside them keeps an undeclared name from
 * being an excess-property error: the stylesheet validation reports it
 * instead, as a `TonedError` listing the declared bridges or properties.
 */
export type BridgeStyle<S> = string extends keyof S
  ? AnyBridgeStyle
  : {
      readonly [N in keyof DeclaredBridges<S>]?: {
        readonly [P in BridgeProperties<DeclaredBridges<S>, N>]?: BridgeValue
      } & { readonly [property: string]: BridgeValue }
    } & AnyBridgeStyle

type DynamicTokenValue<C> = C extends { dynamic: 'number' }
  ? number
  : C extends { dynamic: 'string' }
    ? string
    : never

type TokenStyleAllowed<
  S extends TokenStyleDeclaration,
  ET extends ElementType | undefined,
> = Partial<{
  // `Extract` first, because on the OPEN system (`S` = TokenStyleDeclaration
  // itself) `S[key]` is the union `TokenConfig | Breakpoints | undefined`, which
  // does not extend `TokenConfig<infer V, unknown>`. Without the Extract that
  // branch yields `never`, so TokenStyle<TokenStyleDeclaration> collapses to
  // `Partial<{ [x: string]: never }>` — every style object becomes a type error,
  // and TokenSystem<Concrete> stops being assignable to TokenSystem<open>.
  // Extracting the TokenConfig member keeps the open system permissive while
  // leaving concrete systems strict.
  //
  // The `as` clause drops tokens whose `$types` excludes this element's
  // declared `$kind` — they are not offered, and using one is an error.
  [
    key in TokenKeys<S> as TokenAllowedOn<S[key], ET> extends true ? key : never
  ]: Extract<S[key], AnyTokenConfig> extends TokenConfig<infer V, unknown>
    ? // A token that declared an alphaChannel also accepts `'value/alpha'`.
      // The presence test is on a REQUIRED alphaChannel, so the open system
      // (where the field is merely optional) does not accept alpha values.
      Extract<S[key], { alphaChannel: readonly string[] }> extends never
      ? V[number] | DynamicTokenValue<S[key]>
      :
          | V[number]
          | DynamicTokenValue<S[key]>
          | `${V[number] & string}/${number}`
    : never
}>

/**
 * Tokens whose `$types` exclude this element's `$kind`, mapped to
 * never-valued optionals rather than merely dropped: a dropped key would pass
 * generic-constraint validation (which checks assignability without
 * excess-property freshness), while `paddingX?: never` rejects any value with
 * a readable error.
 */
type TokenStyleForbidden<
  S extends TokenStyleDeclaration,
  ET extends ElementType | undefined,
> = ET extends ElementType
  ? {
      [
        key in TokenKeys<S> as TokenAllowedOn<S[key], ET> extends false
          ? key
          : never
      ]?: never
    }
  : {}
