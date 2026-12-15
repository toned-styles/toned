'use client'

export {
  ConfigProvider,
  type ReactHost,
  type ReactRenderer,
  TonedProvider,
} from './runtime-config.ts'

import {
  type Config,
  type ElementType,
  type NativeInlineStyle,
  type PortableInlineStyle,
  SYMBOL_INIT,
  type TokenStyleDeclaration,
  type WebInlineStyle,
} from '@toned/core'
import type { LiveStyle } from '@toned/core/stylesheet'
import {
  type ComponentPropsWithRef,
  type ElementType as HostElement,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'

import { bind as _bind, useBind as _useBind } from './bind.tsx'
import { builtParts } from './built-parts.tsx'
import { ContainerSizesContext, ContainerStoreContext } from './containers.tsx'
import { createElements as _createElements } from './create-elements.tsx'
import { useOverriddenSheet } from './overrides.tsx'
import { useRuntimeConfig, VALIDATE_SHEET } from './runtime-config.ts'
import { styleView } from './style-view.ts'
import { useTokenConfig } from './token-config.ts'
import { WithinContext } from './within.tsx'

/**
 * `$`-prefixed keys such as `$style` belong to the stylesheet language. Passed
 * to `with()` they would reach the host as an attribute and style nothing.
 */
type NoStylesheetKeys = { [K in `$${string}`]?: never }

/**
 * Props returned for each element in a stylesheet.
 * Includes known properties (style, className) plus dynamic attributes.
 */
type ElementProps<S extends TokenStyleDeclaration = TokenStyleDeclaration> = {
  /** Resolved host fields; use withProps<Host>() for the host's precise style type. */
  style?: Readonly<Record<string, unknown>>
  className?: string
  /** Present so React re-attaches interaction state on commit — safe to spread. */
  ref?: (node: unknown) => void
  /**
   * Merge host props onto this element. Token overrides belong in the stylesheet or an extension of it.
   *
   * Implemented by `addWith` through the web and native hosts' `getProps`, so
   * it exists only when a host is installed — `@toned/react/config` alone has
   * no `getProps` and yields bare elements with no `with`.
   *
   * The return type CARRIES the passed props: `{...s.root.with({ value })}`
   * must still satisfy a consumer whose `value` is required — with() merges
   * className/style/ref/handlers and passes everything else through.
   */
  with: <
    P extends
      | (Record<string, unknown> & NoStylesheetKeys)
      | false
      | null
      | undefined,
  >(
    props: P,
  ) => ElementProps<S> &
    (P extends Record<string, unknown>
      ? Omit<P, 'className' | 'style' | 'ref' | 'with'>
      : {})
  /** Explicit host-prop composition; `with` is its compatibility alias. */
  withProps: <As extends HostElement = 'div'>(
    props:
      | (ComponentPropsWithRef<As> & {
          [K in `data-${string}`]?: unknown
        } & NoStylesheetKeys)
      | false
      | null
      | undefined,
  ) => Omit<ElementProps<S>, 'style' | 'ref'> & ComponentPropsWithRef<As>
} & InteractionHandlerProps

/**
 * The event handlers the platform binding attaches when a stylesheet declares
 * runtime interactions for an element (react-web: mouse/focus; react-native:
 * press/hover/focus). Spread them; do not rely on their presence — css pseudo
 * mode attaches none. Typed explicitly rather than through an index signature
 * so `s.el.anything` does not silently type as `any`.
 */
type InteractionHandlerProps = Partial<{
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onMouseEnter: (event: any) => void
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onMouseLeave: (event: any) => void
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onMouseDown: (event: any) => void
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onFocus: (event: any) => void
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onBlur: (event: any) => void
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onPressIn: (event: any) => void
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onPressOut: (event: any) => void
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onHoverIn: (event: any) => void
  // oxlint-disable-next-line typescript/no-explicit-any -- platform event types vary
  onHoverOut: (event: any) => void
}>

/** Composition methods on a stylesheet — never element names. */
type StylesheetMethod = 'variants' | 'extend'

/**
 * Base type for stylesheets that can be used with useStyles.
 * Uses structural typing to accept any object with SYMBOL_INIT.
 */
type StylesheetLike = {
  // oxlint-disable-next-line typescript/no-explicit-any -- dynamic function signature
  [SYMBOL_INIT]: (...args: any[]) => any
}

/**
 * Recover a stylesheet's generic parameters from its phantom brand.
 *
 * Matching `S extends Stylesheet<any, infer T, any>` does NOT work: Stylesheet
 * expands to an intersection containing a mapped type and is self-referential
 * through StylesheetWithVariants, which defeats inference through the generic
 * reference. The brand is a plain property, so it can be inferred.
 */
type InferMeta<S> = S extends { readonly __toned__?: infer Meta } ? Meta : never

type InferElements<S> =
  InferMeta<S> extends {
    system: infer Sys extends TokenStyleDeclaration
    elements: infer T
  }
    ? { [K in keyof T as K extends string ? K : never]: ElementProps<Sys> }
    : {
        // Fallback for a stylesheet without a recoverable brand. Maps EVERY string
        // key, so the composition methods have to be excluded by name — otherwise
        // `s.extend` types as an element and a typo'd element name resolves to it.
        [
          K in keyof S as K extends StylesheetMethod
            ? never
            : K extends string
              ? K
              : never
        ]: ElementProps
      }

type InferMods<S> = InferMeta<S> extends { mods: infer M } ? M : never
type InferDefaults<S> = InferMeta<S> extends { defaults: infer D } ? D : {}
type InputMods<S> = Omit<InferMods<S>, keyof InferDefaults<S>> &
  Partial<
    Pick<InferMods<S>, Extract<keyof InferDefaults<S>, keyof InferMods<S>>>
  >
type VariantArgs<S> = [InferMods<S>] extends [never]
  ? []
  : {} extends InputMods<S>
    ? [state?: InputMods<S>]
    : [state: InputMods<S>]
/**
 * Hook to use a stylesheet in a React component.
 *
 * @param stylesheet - The stylesheet created with `stylesheet()` or `stylesheet().variants()`
 * @param args - The variant state; required when the stylesheet has axes without defaults
 * @returns An object with element keys that can be spread onto React elements
 *
 * @example
 * ```tsx
 * const s = useStyles(styles, { size: 'm', variant: 'accent' })
 * return <button {...s.container}><span {...s.label}>Click</span></button>
 * ```
 */
export function useStyles<T extends StylesheetLike>(
  stylesheet: T,
  ...args: VariantArgs<T>
): InferElements<T>

export function useStyles<T extends StylesheetLike>(
  stylesheet: T,
  mods?: object,
) {
  // An ancestor's StyleOverrides may swap this sheet for one derived from it.
  const sheet = useOverriddenSheet(stylesheet)
  const legacySizes = useContext(ContainerSizesContext)
  const containerScope = useContext(ContainerStoreContext)
  const readSizes = useCallback(
    () =>
      containerScope
        ? containerScope.legacy === legacySizes
          ? containerScope.store.snapshot()
          : { ...containerScope.store.snapshot(), ...legacySizes }
        : legacySizes,
    [containerScope, legacySizes],
  )
  const containerSizes = readSizes()
  const committed = useRef<{ stylesheet: object; candidate: unknown } | null>(
    null,
  )
  const config: Config & { [VALIDATE_SHEET]?: (sheet: object) => void } =
    useTokenConfig(useRuntimeConfig(sheet))
  // oxlint-disable-next-line react/void-use-memo -- renderer validation diagnoses an unsupported sheet by throwing; memoized so it runs once per renderer and sheet identity.
  useMemo(() => config[VALIDATE_SHEET]?.(sheet), [config, sheet])
  // A candidate is private to this render. In particular a suspended render
  // cannot publish mods, refs, subscriptions, or token values to the live tree.
  const prepared = sheet[SYMBOL_INIT](config, mods)
  prepared.prepare?.(
    // oxlint-disable-next-line react/refs -- reads, never writes, the committed candidate so this render can carry its state forward; publication happens in the layout effect.
    committed.current?.stylesheet === stylesheet
      ? committed.current.candidate
      : undefined,
  )
  // Native reads the context markers its ancestors provide; web CSS carries
  // them with no JS.
  const within = useContext(WithinContext)
  if (config.platform === 'native') prepared.applyWithin?.(within)
  const conditions = prepared.conditionState?.(containerSizes)
  if (conditions) {
    Object.assign(prepared.modsState, conditions)
    prepared.matchStyles()
  }
  // A candidate that would commit exactly what is committed yields the
  // committed controller: the layout effect's dependencies are then equal, so
  // its commit and host write-back do not run. Nothing is written either way.
  const candidate = prepared.retained?.() ?? prepared
  useLayoutEffect(() => {
    committed.current = { stylesheet, candidate }
    const unmount = candidate.mount?.()
    const syncMeasurements = () => {
      const conditions = candidate.conditionState?.(readSizes())
      if (conditions) candidate.applyState(conditions)
    }
    const unsubscribe = containerScope?.store.subscribe(
      syncMeasurements,
      candidate.containerDependencies(),
    )
    // A measurement can change after render or during child attachment. Read
    // it again in the commit phase before the browser/native host paints.
    if (containerScope) syncMeasurements()
    return () => {
      unsubscribe?.()
      unmount?.()
    }
  }, [candidate, stylesheet, containerScope, readSizes])
  return styleView(candidate)
}

/**
 * A bound element component (`<s.Root/>`).
 *
 * Without `as`, it renders the primitive its `$kind` selects through the
 * config's `resolveElement`. The host element is configuration, unknown
 * statically, so that signature's props stay open.
 *
 * With `as`, it renders exactly that intrinsic or component, and the props are
 * INFERRED from it: `<s.Root as="button" type="submit"/>` checks against
 * 'button', `<s.Root as={Comp}/>` against Comp's own props — required props
 * required, wrong values rejected. The no-`as` signature forbids `as`
 * entirely, so a mistyped `as` call cannot fall through to the open signature
 * and silently pass.
 *
 * `const` keeps `as="div"` inferred as the literal 'div'. Without it the
 * literal widens to `string` whenever the host's `JSX.IntrinsicElements`
 * carries a PATTERN key — React Three Fiber's `ThreeElements` is keyed
 * `Uncapitalize<string>` — and `ComponentPropsWithRef<string>` is `{}`, which
 * would reject every child and host prop.
 */
type BoundCallable = {
  <const As extends HostElement>(
    props: { as: As } & Omit<ComponentPropsWithRef<As>, 'as'> & PartStyleProp,
  ): ReactElement
  (
    props?: { as?: never } & PartStyleProp & Record<string, unknown>,
  ): ReactElement
}

/**
 * One instance's animation timing: milliseconds, or CSS time on the web. A
 * number retimes the part's player on native and is written as `ms` on the web.
 */
type AnimationTiming = {
  animationDelay?: number | `${number}ms` | `${number}s`
  animationDuration?: number | `${number}ms` | `${number}s`
}

/**
 * A part's run-time values: `$dynamic={{ left }}` declares them with this
 * render; `$dynamic={live}` (from `useLiveStyle`) patches the host on each
 * `live.set` without one. Either sits above the part's stylesheet and below a
 * caller's `style`.
 */
export type PartStyleInput =
  | (PortableInlineStyle & AnimationTiming)
  | (Omit<WebInlineStyle, keyof AnimationTiming> & AnimationTiming)
  | (NativeInlineStyle<ElementType | undefined> & AnimationTiming)
  // oxlint-disable-next-line typescript/no-explicit-any -- a live style of any value shape; its own set() is typed where it is created
  | LiveStyle<any>
type PartStyleProp = {
  $dynamic?: PartStyleInput | false | null
  /**
   * A style an animation library drives off the JavaScript thread, such as a
   * Reanimated `useAnimatedStyle`. The host receives it untouched, after the
   * part's and the caller's styles; Toned never reads or writes it.
   */
  $animated?: object | false | null
}

/**
 * A bound stylesheet: each declared element becomes a component that renders the
 * primitive its `$kind` selects (via the config's `resolveElement`) — or the
 * `as` target — with the resolved styles applied, and ALSO carries the raw
 * prop-bag (`.with`/`.style`/`.className`) for escape-hatch spreading. Keys are
 * exactly the declared elements — `s.Nope` is a compile error, not `any`.
 */
type BoundElementsOf<T> = {
  [K in keyof InferElements<T>]: BoundCallable & InferElements<T>[K]
}

/** Stable parts and an optional, hostless variant provider. Parts used outside
 * their family provider resolve base styles plus declared defaults. */
export type ElementsOf<T> = ((
  props: ([InferMods<T>] extends [never] ? {} : InputMods<T>) & {
    children?: ReactNode
  },
) => ReactElement) & { [K in keyof InferElements<T>]: BoundCallable }

type ReservedElementName =
  | keyof CallableFunction
  // oxlint-disable-next-line typescript/no-wrapper-object-types -- the Object interface lists the prototype members a part name would shadow; `keyof object` is never.
  | keyof Object
  // Legacy Object.prototype members also satisfy the runtime `part in Elements`
  // check, although modern TypeScript's Object interface omits them.
  | '__proto__'
  | '__defineGetter__'
  | '__defineSetter__'
  | '__lookupGetter__'
  | '__lookupSetter__'
  | 'displayName'
  | '$$typeof'
  | 'render'
  | 'defaultProps'
  | 'propTypes'
type ElementsConstraint<T> =
  Extract<keyof InferElements<T>, ReservedElementName> extends never
    ? [InferMods<T>] extends [never]
      ? unknown
      : Extract<keyof InferMods<T>, 'children' | 'key' | 'ref'> extends never
        ? unknown
        : {
            readonly 'Toned: variant axes cannot be children, key or ref': never
          }
    : { readonly 'Toned: part name conflicts with component metadata': never }

/** Call at module scope; no host configuration or token values are read here. */
export const createElements = _createElements as unknown as <
  T extends StylesheetLike,
>(
  stylesheet: T & ElementsConstraint<T>,
) => ElementsOf<T>

/**
 * Mod-less module-level binding for a stylesheet with no variants:
 * `const { Root, Label } = bind(styles)`. The general form is `useBind`.
 */
export const bind = _bind as <T extends StylesheetLike>(
  stylesheet: T,
) => BoundElementsOf<T>

/**
 * The classes of the parts a script builds, published by the server. DOM a
 * script writes never passes through React, so it cannot carry a part's
 * class unless the page says what it is: this renders
 * `<script type="application/json" data-toned-built>` mapping each name the
 * script writes to its part's compiled class, and the script reads it. No
 * toned code runs in the browser. The renderer must be bound to a subset
 * build's manifest, so every part is a class rather than an inline style.
 */
export const BuiltParts = builtParts(useStyles as never)

export { type LiveStyle, type LiveStyleValues, useLiveStyle } from './live.ts'
export { styleByProps } from './part-host.tsx'
export { ContainerSizesContext } from './containers.tsx'
export { WithinContext } from './within.tsx'
export { registerRenderer, type ServerRenderer } from './server-registry.ts'
export type { StyleOverride } from './overrides.tsx'
export { StyleOverrides } from './overrides.tsx'

/**
 * An EXPORTABLE stylesheet type. A full sheet's inferred type can exceed
 * TypeScript's declaration-emit limits (TS7056), so a module exporting its
 * sheet for others to `extend` annotates with this — trading per-element rule
 * typing at foreign call sites for an emittable declaration. Inside the owning
 * module, `typeof <sheet>` stays fully typed.
 */
export type OverridableStylesheet = StylesheetLike

export const useBind = _useBind as <T extends StylesheetLike>(
  stylesheet: T,
  ...args: VariantArgs<T>
) => BoundElementsOf<T> & {
  readonly $props: InferElements<T>
  $scope: (children: ReactNode) => ReactElement
}
