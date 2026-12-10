/**
 * Stylesheet type definitions.
 *
 * @module types/stylesheet
 */

import type { CssOnlyPseudoState, PseudoState } from '../utils/pseudo.ts'
import type { SYMBOL_INIT, SYMBOL_REF } from '../utils/symbols.ts'

/*
 * Re-exported so a CONSUMER package can emit a declaration for an exported
 * stylesheet. A sheet's type has symbol-keyed members, and tsc will only name
 * those symbols in a `.d.ts` if the emitting file has them in scope, resolved
 * against the module the type is declared in — this one. Without this the
 * export fails with TS4023 and the only escape is annotating the sheet
 * `OverridableStylesheet`, which erases the element, system and variant
 * typing that every override then loses.
 */
export type { SYMBOL_INIT, SYMBOL_REF }

import type { GridArea, GridDefinition } from '../grid/index.ts'
import type { QueryBuilder } from '../system/queries.ts'
import type { QueryKey, ValidQueryKey } from '../system/query-key.ts'
import type { StateDeclaration, StateRelation } from '../system/states.ts'
import type { WidthAtomOf } from '../system/widths.ts'
import type { WebRules } from '../web/rules.ts'
import type { PartCascadeCheck } from './cascade.ts'
import type { EditorOnly } from './editor-mode.ts'
export declare const DEFAULT_KIND: unique symbol
/** Type-only key carrying the target a cross-part shorthand key is checked
 *  against (see ElementStyleNew); never written, never at runtime. */
declare const CROSS_PART: unique symbol
/** Type-only key: the target a written cross-element key is checked against
 *  inside variant rules. */
declare const CROSS_ELEMENT: unique symbol
export type DefaultSystemKind = { readonly [DEFAULT_KIND]: 'view' }

import type { StyleBridgeCheck, ValidateBridge } from './bridges.ts'
import type { ComposableParts } from './composition.ts'
import type { Config, Platform } from './config.ts'
import type {
  ContextInCondition,
  ContextMarker,
  DeclaredContexts,
  ValidateContextMarker,
  WithinKey,
} from './contexts.ts'
import type {
  ElementKeyError,
  FirstBadAtom,
  IsLiteral,
  QuoteList,
  StyleKeyError,
  TonedError,
} from './errors.ts'
import type { StyleKeywordCheck } from './keywords.ts'
import type {
  AllowsCssExtensions,
  CssExtensionError,
  PlatformAliasCheck,
  StaticConditionCheck,
  StyleEntryOf,
  StyleObjectOf,
} from './targets.ts'
import type {
  AnyTokenConfig,
  Breakpoints,
  ElementType,
  TokenConfig,
  TokenStyle,
  TokenStyleDeclaration,
} from './tokens.ts'
import type { StyleVariablesCheck } from './variables.ts'
import type { ValidVariantKey } from './variant-keys.ts'

/** Extract breakpoint keys from a system configuration */
type InferBreakpoints<R> = R extends { media: infer M }
  ? M
  : R extends { breakpoints?: Breakpoints<infer X> }
    ? X
    : {}

/**
 * Declared containers (`containers` config) → their `'<name>/<step>'`
 * condition keys, used exactly like breakpoint keys (`'@card/md': {…}`).
 */
type InferContainerConditions<R> = R extends {
  containers?: infer C extends Record<string, Record<string, unknown>>
}
  ? {
      [N in keyof C & string]: `${N}/${keyof C[N] & string}`
    }[keyof C & string]
  : never

/**
 * The condition-EXPRESSION key shapes: DECLARED width atoms (`'@>=600px'`,
 * `'@card/>=300px'`, from `conditions.widths`; an undeclared width is a
 * compile error naming where to declare it), negations, and compound (`&`) /
 * disjunctive (`|`) expressions — what the `cq`/`bp`/`not`/`and`/`or`
 * builders serialize to.
 *
 * These also compose inside element rules. ValidateDeclaration checks the
 * actual inferred keys recursively, so a pattern key cannot suppress token
 * typo checks on the surrounding object.
 */
type ConditionExprKeys<R> =
  | `@${WidthAtomOf<R>}`
  // Wide on purpose: `not()` cannot statically name the atom it negates.
  | `@!${string}`
  | `@${string}&${string}`
  | `@${string}|${string}`

/** Declared state aliases (`states` config) → their `:alias` stylesheet keys. */
type InferStatePseudos<R> = R extends { states?: infer States }
  ? States extends Record<string, StateDeclaration>
    ? `:${keyof States & string}`
    : never
  : never

/** The declared states that offer `Relation` (see system/states.ts). */
type StatesWithRelation<R, Relation extends StateRelation> = R extends {
  states?: infer States
}
  ? States extends Record<string, StateDeclaration>
    ? {
        [K in keyof States & string]: States[K] extends {
          relations: readonly (infer Declared)[]
        }
          ? Relation extends Declared
            ? K
            : never
          : never
      }[keyof States & string]
    : never
  : never

/** The lowered channel keys, for the states that declare each relation. */
type InferStateChannels<S> =
  | `:src-${StatesWithRelation<S, 'ancestor'>}`
  | `:sib-${StatesWithRelation<S, 'sibling'>}`

/** String, number, or symbol (for object keys) */
type StringOrNumber = string | number | symbol

/** Variant modifier values - used for conditional styling */
export type ModType = Record<string, string | boolean | number>

/** Supported pseudo-class selectors */
/*
 * Derived from the runtime lists rather than restated, so the CSS-only states
 * (`:focus-visible`, `:focus-within`, and the cross-element channels) cannot
 * drift out of the type. StylesheetInput is used as a CONSTRAINT, which does
 * no excess property checking, so a missing state would go unnoticed there and
 * surface only in `extend`, which checks its rules exactly.
 */
export type Pseudo = PseudoState | CssOnlyPseudoState

/** Extract string keys from a type */
export type PickString<K> = K extends string ? K : never

/** Brand symbol for internal type discrimination */
export declare const _internalBrand: unique symbol

/** A skipped `t()` argument, as produced by `cond && { ... }` */
type Falsy = false | null | undefined

/** Later keys replace earlier ones, as `Object.assign` does at runtime */
type Override<L, R> = Omit<L, keyof R> & R

/**
 * Fold `t()` arguments left to right. Intersecting them instead would reduce
 * `t({ bgColor: 'a' }, { bgColor: 'b' })` to `never`. An argument that may be
 * falsy only may apply, so it widens the result instead of replacing it.
 */
type Merge<D extends unknown[], Acc = object> = D extends [
  infer First,
  ...infer Rest,
]
  ? Merge<
      Rest,
      [Exclude<First, Falsy>] extends [never]
        ? Acc
        : [Extract<First, Falsy>] extends [never]
          ? Override<Acc, First>
          : Acc | Override<Acc, Exclude<First, Falsy>>
    >
  : Acc

/**
 * A token style plus the nested `':pseudo'` and `'@breakpoint'` blocks that both
 * `t()` and `stylesheet()` accept.
 *
 * Breakpoint keys are derived from the system's `breakpoints` config, so a
 * system declaring `{ sm, md, lg }` offers exactly `'@sm' | '@md' | '@lg'`.
 * Uses the same checked element vocabulary as stylesheets, including named
 * conditions and platform branches. Cross-part ownership still requires a sheet.
 *
 * @example
 * ```ts
 * const style: TokenStyleWithSelectors<System> = {
 *   bgColor: 'primary',
 *   ':hover': { bgColor: 'secondary' },
 *   '@sm': { padding: 4, $style: { opacity: 0.5 } },
 * }
 * ```
 */
export type TokenStyleWithSelectors<
  S extends TokenStyleDeclaration,
  AvailablePseudo extends string = Pseudo | InferStatePseudos<S>,
  AvailableBreakpoints extends StringOrNumber =
    | keyof InferBreakpoints<S>
    | InferContainerConditions<S>,
> = ElementStyleNew<S, AvailablePseudo, AvailableBreakpoints>

/**
 * The `t()` function type - creates styled objects from token values.
 *
 * @template S - The token style declaration
 *
 * @example
 * ```ts
 * const { t } = defineSystem({ id: 'app', tokens: { bgColor, padding } })
 * const style = t({ bgColor: 'primary', padding: 2 })
 * ```
 */
export type TFun<S extends TokenStyleDeclaration> = <
  D extends (TokenStyleWithSelectors<S> | Falsy)[],
>(
  ...values: [...D]
) => Merge<D> & ResolvedTokenStyle<S>

/** Public name for inferred shorthand/part bags during declaration emission. */
export interface ResolvedTokenStyle<S extends TokenStyleDeclaration> {
  /** @internal */
  [SYMBOL_REF]: TokenSystem<S>
  /** Resolved inline styles */
  // oxlint-disable-next-line typescript/no-explicit-any -- spread into either platform's host style prop
  readonly style: Record<string, any>
  /** Generated class name string */
  readonly className: string | undefined
}

/**
 * Element style definition with support for pseudo-classes and breakpoints.
 *
 * @example
 * ```ts
 * const element: ElementStyleNew<System> = {
 *   bgColor: 'primary',
 *   ':hover': { bgColor: 'secondary' },
 *   '@sm': { padding: 4 }
 * }
 * ```
 */
type ScrollDirection =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'inline-start'
  | 'inline-end'
  | 'block-start'
  | 'block-end'

/** The keys each opt-in family adds (`SystemDefinition.pseudoElements`). */
type FamilyKeys = {
  'scroll-button': '::scroll-button(*)' | `::scroll-button(${ScrollDirection})`
  'scroll-marker': '::scroll-marker'
  'scroll-marker-group': '::scroll-marker-group'
}

/** Type-only key carrying the pseudo element families a system draws. */
export declare const PSEUDO_FAMILIES: unique symbol

/** The marker `defineSystem` adds: the families its `pseudoElements` lists
 *  (`never` when none). Named, so a declaration file can name it (TS4023). */
export type DrawnPseudoElements<F extends string> = {
  readonly [PSEUDO_FAMILIES]: F
}

/** The pseudo element keys a part of `S` takes: `::before`, `::after` and
 *  the families the system declares. `PSEUDO_ELEMENTS` in
 *  core/pseudo-elements.ts lists the same keys at runtime. */
export type PseudoElementKey<S = unknown> =
  | '::before'
  | '::after'
  | (S extends { readonly [PSEUDO_FAMILIES]: infer F }
      ? F extends keyof FamilyKeys
        ? FamilyKeys[F]
        : never
      : never)

/** The states a pseudo element's block takes as its own
 *  (`PSEUDO_ELEMENT_STATES`); a direction takes none. */
type OwnStates<K> = K extends '::scroll-button(*)'
  ? ':hover' | ':focus' | ':focus-visible' | ':active' | ':disabled'
  : K extends '::scroll-marker'
    ? ':hover' | ':focus-visible' | ':target-current'
    : never

export type ElementStyleNew<
  S extends TokenStyleDeclaration,
  AvailablePseudo extends string = Pseudo | InferStatePseudos<S>,
  AvailableBreakpoints extends StringOrNumber =
    | keyof InferBreakpoints<S>
    | InferContainerConditions<S>,
  ET extends ElementType | undefined = undefined,
  Host extends Platform | undefined = undefined,
  Parts extends string = never,
  Static extends boolean = true,
> = TokenStyle<S, ET, Host> & {
  /** Declares a measured container using this system's finite name set. */
  container?: 'container' extends keyof S
    ? S['container'] extends TokenConfig<infer Values, unknown>
      ? Values[number]
      : never
    : S extends { containers: infer C }
      ? keyof C & string
      : never
  $kind?: Static extends true ? ET : never
  /** @deprecated Use $kind. */
  $$type?: Static extends true ? ET : never
  /**
   * The context this part provides to its subtree (`'card'`, or
   * `'prose=faq'` for a valued context; a list when it provides two).
   * Static: set it on the part or in a variant block.
   */
  $context?: Static extends true
    ? // `string & {}` keeps the declared markers as completions while an
      // undeclared one reaches the validation, whose TonedError names them.
      | ContextMarker<S>
      | (string & {})
      | readonly (ContextMarker<S> | (string & {}))[]
    : ContextInCondition
} & {
  /**
   * The part's pseudo element (`::before`, `::after` and the families the
   * system declares): token fields under the
   * part's own conditions. Web only; native drops the block.
   */
  [P in PseudoElementKey<S>]?: ElementStyleNew<
    S,
    AvailablePseudo | OwnStates<P>,
    AvailableBreakpoints,
    ET,
    Host,
    Parts,
    false
  >
} & {
  /** Inside the nearest provider of a declared context (system/contexts.ts). */
  [K in WithinKey<S, Host>]?: ElementStyleNew<
    S,
    AvailablePseudo,
    AvailableBreakpoints,
    ET,
    Host,
    Parts,
    false
  >
} & {
  [
    P in AvailablePseudo | InferStateChannels<S> | `:${string}:${string}`
  ]?: ElementStyleNew<
    S,
    AvailablePseudo,
    AvailableBreakpoints,
    ET,
    Host,
    Parts,
    false
  >
} & {
  [
    B in AvailableBreakpoints as `@${B & string}` | `@media ${B & string}`
  ]?: ElementStyleNew<
    S,
    AvailablePseudo,
    AvailableBreakpoints,
    ET,
    Host,
    Parts,
    false
  >
} & {
  [
    K in InferContainerAliases<S> | ConditionExprKeys<S> | QueryKey
  ]?: ElementStyleNew<
    S,
    AvailablePseudo,
    AvailableBreakpoints,
    ET,
    Host,
    Parts,
    false
  >
} & {
  /** A platform block: merged in on that platform only. */
  [P in Platform as `@platform ${P}`]?: Host extends Platform
    ? P extends Host
      ? ElementStyleNew<
          S,
          AvailablePseudo,
          AvailableBreakpoints,
          ET,
          P,
          Parts,
          false
        >
      : never
    : ElementStyleNew<
        S,
        AvailablePseudo,
        AvailableBreakpoints,
        ET,
        P,
        Parts,
        false
      >
} & {
  /** @deprecated Write `'@platform web'` / `'@platform native'`. */
  [P in Platform as `@platform.${P}`]?: Host extends Platform
    ? P extends Host
      ? ElementStyleNew<
          S,
          AvailablePseudo,
          AvailableBreakpoints,
          ET,
          P,
          Parts,
          false
        >
      : never
    : ElementStyleNew<
        S,
        AvailablePseudo,
        AvailableBreakpoints,
        ET,
        P,
        Parts,
        false
      >
} & {
  /*
   * A cross-part shorthand (`'Item:hover'`) selects one source. Use q.all/any
   * keys for multiple sources; recursive shorthand expansion makes generic
   * schema unions explode.
   *
   * The keys are NOT enumerated here. `[K in `${Parts}${AvailablePseudo}`]`
   * would give every part one optional member per sibling part per pseudo, at
   * every nesting level — a sheet would cost parts² × pseudos (160 parts:
   * 4.95s of check time against 0.64s without it). The target a cross-part
   * key is checked against rides this one type-only member instead, and
   * ValidateDeclaration checks the keys actually WRITTEN against it.
   */
  [CROSS_PART]?: ElementStyleNew<
    S,
    AvailablePseudo,
    AvailableBreakpoints,
    ET,
    Host,
    never,
    false
  >
} & (Host extends 'web'
    ? AllowsCssExtensions<S> extends true
      ? { $grid?: GridDefinition; $area?: GridArea; $webRules?: WebRules }
      : {
          $grid?: CssExtensionError<'$grid'>
          $area?: CssExtensionError<'$area'>
          $webRules?: CssExtensionError<'$webRules'>
        }
    : {})

type InferContainerAliases<S> = S extends {
  containers?: infer C extends Record<string, Record<string, unknown>>
}
  ? {
      [N in keyof C & string]: `@container ${N} ${keyof C[N] & string}`
    }[keyof C & string]
  : never

/** The `$kind` (or legacy `$$type`) an element declared in the input, if any. */
export type InferElementType<
  T,
  K,
  Default extends ElementType | undefined = undefined,
> = K extends keyof T
  ? T[K] extends { $kind: infer TT extends ElementType }
    ? TT
    : T[K] extends { $$type: infer TT extends ElementType }
      ? TT
      : Default
  : undefined

/** Extract element names from stylesheet input (excluding selectors) */
export type ExtractElements<T> = {
  [K in keyof T]: K extends
    | `${string}:${string}`
    | `[${string}]`
    | `@${string}`
    | 'prototype'
    ? never
    : K
}[keyof T]

/**
 * Map of element names to their styles.
 * Used in cross-element selectors and variants.
 */
export type ElementMap<
  S extends TokenStyleDeclaration,
  Elements extends string,
  Kinds extends Partial<Record<Elements, ElementType | undefined>> = {},
> = {
  [E in Elements]?: ElementStyleNew<
    S,
    Pseudo | InferStatePseudos<S>,
    keyof InferBreakpoints<S> | InferContainerConditions<S>,
    E extends keyof Kinds ? Kinds[E] : undefined,
    undefined,
    // Never the part names: the shape does not use them (cross-part keys are
    // checked by ValidateDeclaration), and passing them would make each
    // sheet's element shape a distinct type whose keys resolve again per sheet.
    never,
    false
  >
}

type DeclarationKinds<S, T, Elements extends string, Kinds> = {
  [E in Elements]: E extends keyof Kinds
    ? Kinds[E]
    : InferElementType<
        T,
        E,
        S extends { [DEFAULT_KIND]: 'view' } ? 'view' : undefined
      >
}

/**
 * Cross-element selectors (e.g. `'container:hover'`, `'trigger:open'`).
 *
 * Interaction pseudos and their combos, PLUS a single declared-state suffix
 * (`'trigger:open'`) — a parent's data-state styling a descendant. A single
 * state only: compound `state:hover` cross keys stay out of the CSS channel.
 */
/** What may follow a part name in a cross-element key (`'Item:hover'`,
 *  `'Root~:open'`). */
type CrossSuffix<S extends TokenStyleDeclaration> =
  | ':active'
  | ':active:focus'
  | ':active:focus:hover'
  | ':active:hover'
  | ':focus'
  | ':focus:hover'
  | ':hover'
  | Pseudo
  | `:${StatesWithRelation<S, 'ancestor'>}`
  | `~${Pseudo | `:${StatesWithRelation<S, 'sibling'>}`}`

/**
 * The message for a cross key whose declared state does not offer the
 * relation it is read through: a missing property named after the fix.
 */
type RelationNotDeclared<
  K,
  Elements extends string,
  S extends TokenStyleDeclaration,
> = K extends `${infer _Part extends Elements}~:${infer State}`
  ? `:${State}` extends InferStatePseudos<S>
    ? {
        [
          M in `Toned: '${K & string}' needs state '${State}' to declare the sibling relation, e.g. states: { '${State}': { selector, relations: ['sibling'] } }`
        ]: never
      }
    : never
  : K extends `${infer _Part extends Elements}:${infer State}`
    ? `:${State}` extends InferStatePseudos<S>
      ? {
          [
            M in `Toned: '${K & string}' needs state '${State}' to declare the ancestor relation, e.g. states: { '${State}': { selector, relations: ['ancestor'] } }`
          ]: never
        }
      : never
    : never

/**
 * Declared responsive pairs (system/responsive.ts): the record form of
 * `responsiveTokens`. The legacy list (every condition) and no declaration
 * are `never`, which makes the checks below free.
 */
type ResponsivePairsOf<S> = S extends { responsiveTokens?: infer R }
  ? R extends readonly unknown[]
    ? never
    : R extends Readonly<Record<string, readonly string[]>>
      ? R
      : never
  : never

type QuotedNames<T, Acc extends string = ''> = T extends readonly [
  infer Head extends string,
  ...infer Rest,
]
  ? QuotedNames<Rest, Acc extends '' ? `'${Head}'` : `${Acc}, '${Head}'`>
  : Acc extends ''
    ? 'no condition'
    : Acc

/** The keys a condition block sets directly, its `$style` included. */
type BlockKeys<Block> =
  | (keyof Block & string)
  | (Block extends { $style?: infer Style } ? keyof Style & string : never)

/** One message per pair-declared token set under condition `B` it does not
 *  declare. */
type UndeclaredPairs<Keys extends string, B extends string, R> = {
  [T in Keys & keyof R & string]: R[T] extends readonly (infer Declared)[]
    ? B extends Declared
      ? never
      : `Toned: ${T} has no responsive atom under '@${B}': responsiveTokens declares ${T} for ${QuotedNames<R[T]>} only. Add '${B}' to responsiveTokens.${T}, or move the value out of '@${B}'`
    : never
}[Keys & keyof R & string]

/** The named condition a written key opens directly (`'@md'`, `'@media md'`). */
type NamedCondition<
  K,
  Names extends string,
> = K extends `@media ${infer B extends Names}`
  ? B
  : K extends `@${infer B extends Names}`
    ? B
    : never

type PartPairMessages<P, R, Names extends string> = {
  [K in keyof P & string]: K extends
    | '@platform web'
    | '@platform.web'
    | '@platform native'
    | '@platform.native'
    ? PartPairMessages<P[K], R, Names>
    : [NamedCondition<K, Names>] extends [never]
      ? never
      : UndeclaredPairs<BlockKeys<P[K]>, NamedCondition<K, Names>, R>
}[keyof P & string]

type PairCheck<M> = [M] extends [never]
  ? unknown
  : { [Message in M & string]: never }

/**
 * A part setting a pair-declared responsive token directly under a named
 * condition the token does not declare: a required property naming the fix.
 * Nested conditions (`':hover': { '@lg': … }`) compile to a chain and pass.
 */
type PartPairCheck<S, P> = [ResponsivePairsOf<S>] extends [never]
  ? unknown
  : PairCheck<
      PartPairMessages<
        P,
        ResponsivePairsOf<S>,
        keyof InferBreakpoints<S> & string
      >
    >

/** The same check for a root condition block (`'@lg': { Root: { … } }`). */
type RootPairCheck<S, K, Block> = [ResponsivePairsOf<S>] extends [never]
  ? unknown
  : [NamedCondition<K, keyof InferBreakpoints<S> & string>] extends [never]
    ? unknown
    : PairCheck<
        {
          [Part in keyof Block & string]: UndeclaredPairs<
            BlockKeys<Block[Part]>,
            NamedCondition<K, keyof InferBreakpoints<S> & string>,
            ResponsivePairsOf<S>
          >
        }[keyof Block & string]
      >

/**
 * The message for a part's channel key (`':sib-disabled'`, `':src-open'`: the
 * lowered spelling of `'Control~:disabled'` / `'Control:disabled'`) whose
 * declared state does not offer that relation; otherwise `never`.
 */
type ChannelNotDeclared<
  K,
  S extends TokenStyleDeclaration,
> = K extends `:${infer Channel extends 'sib' | 'src'}-${infer State}`
  ? `:${State}` extends InferStatePseudos<S>
    ? {
        [
          M in `Toned: '${K & string}' needs state '${State}' to declare the ${Channel extends 'sib' ? 'sibling' : 'ancestor'} relation, e.g. states: { '${State}': { selector, relations: ['${Channel extends 'sib' ? 'sibling' : 'ancestor'}'] } }`
        ]: never
      }
    : never
  : never

/**
 * Whether a WRITTEN key is a cross-element key, matched with `infer` so the
 * `${Elements}${CrossSuffix}` union is never built. Enumerating it as mapped
 * keys (root, variant conditions, and each part) would make a sheet cost
 * parts x suffixes, instantiated again for every sheet.
 */
type IsCrossElementKey<
  K,
  Elements extends string,
  S extends TokenStyleDeclaration,
> = K extends `${infer _Part extends Elements}:${infer Rest}`
  ? `:${Rest}` extends CrossSuffix<S>
    ? true
    : false
  : K extends `${infer _Part extends Elements}~${infer Rest}`
    ? `~${Rest}` extends CrossSuffix<S>
      ? true
      : false
    : false

/**
 * One element's rules, exactly as `StylesheetInput` accepts them.
 *
 * The single source for "what may be written about an element": the authoring
 * surface below and `extend`'s rules type both use THIS, so the two
 * cannot drift. Re-deriving the pseudo and breakpoint arguments at a second
 * site would let an extension reject `:focus-visible` and `@field-group/md`
 * while the stylesheet accepts them.
 */
export type AuthoredElementStyle<
  S extends TokenStyleDeclaration,
  ET extends ElementType | undefined = undefined,
  // Kept for compatibility; the shape does not depend on it. Cross-part keys are
  // checked by ValidateDeclaration, which receives the parts itself, so the
  // element shape is instantiated ONCE per system and element kind and shared
  // by every sheet, instead of once per sheet's part-name union.
  _Parts extends string = never,
  Host extends Platform | undefined = undefined,
> = ElementStyleNew<
  S,
  Pseudo | InferStatePseudos<S>,
  keyof InferBreakpoints<S> | InferContainerConditions<S>,
  ET,
  Host,
  never
>

/**
 * `keyof Shape`, computed ONCE per shape. A bare `keyof` inside a conditional
 * is recomputed on every instantiation — for an element shape that is every
 * token and every key pattern, resolved again for each key written at each
 * nesting level (~300k instantiations on a 160-part sheet). A conditional
 * type's instantiations are cached by their arguments, so wrapping it makes
 * the key set a lookup.
 */
type ShapeKeys<T> = [T] extends [unknown] ? keyof T : never

/** Validate inferred object keys recursively, including computed atom keys. */
type ValidCompound<
  Key extends string,
  States extends string,
> = Key extends `:${infer First}:${infer Rest}`
  ? `:${First}` extends States
    ? ValidCompound<`:${Rest}`, States>
    : false
  : Key extends States
    ? true
    : false
export type ValidateDeclaration<
  Input,
  Shape,
  S extends TokenStyleDeclaration,
  Parts extends string = never,
  Local extends boolean = false,
  /*
   * `true` only for a stylesheet's own parts, where the authored shape is
   * intersected alongside and already checks every plain leaf. There a plain
   * leaf answers `unknown` instead of being validated a second time — that
   * re-check would be ~75% of a part's type cost. Special subtrees (computed query
   * keys, compound pseudos, cross-part and cross-element keys) switch it back
   * off: their leaves are the only contextual type those keys get (see ValidLeaf).
   */
  Light extends boolean = false,
  /*
   * The whole sheet, for the variables it sets (see types/variables.ts);
   * `unknown` where there is no sheet to look in (a fragment, variant rules),
   * which turns the variable check off.
   */
  Root = unknown,
> = {
  [K in keyof Input]: K extends ShapeKeys<Shape>
    ? K extends QueryKey | `:${string}:${string}` | ConditionExprKey
      ? // In the shape (as a pattern), so a Light walk stays Light below it.
        ValidateSpecial<Input, Shape, S, Parts, Local, K, Light, Root>
      : K extends '$bridge'
        ? ValidateBridge<Input[K], S>
        : K extends '$context'
          ? ValidateContextMarker<Input[K], Shape[K], S>
          : [
                K extends '$style' | `$named$_${string}`
                  ? false
                  : K extends `$${string}`
                    ? true
                    : false,
              ] extends [true]
            ? // A `$` member is a VALUE (`$webRules: webRules(…)`, a `$grid`
              // definition, `$compose`), never nested rules — only `$style` (and
              // a variant's named fragments, which are rules) are walked.
              // Descending into a constructed value would re-walk its whole type
              // (csstype's ~800 properties for every `$webRules`) per sheet.
              Light extends true
              ? unknown
              : ValidLeaf<Input[K], Shape[K]>
            : K extends '$style'
              ? ValidateStyle<Input[K], Shape[K], S, Parts, Local, Light, Root>
              : Light extends true
                ? Input[K] extends object
                  ? Input[K] extends readonly unknown[]
                    ? unknown
                    : NonNullable<Shape[K]> extends object
                      ? ValidateDeclaration<
                          Input[K],
                          NonNullable<Shape[K]>,
                          S,
                          Parts,
                          K extends Parts ? true : Local,
                          Light,
                          Root
                        >
                      : unknown
                  : unknown
                : Input[K] extends readonly unknown[]
                  ? ValidLeaf<Input[K], Shape[K]>
                  : Input[K] extends object
                    ? NonNullable<Shape[K]> extends object
                      ? ValidateDeclaration<
                          Input[K],
                          NonNullable<Shape[K]>,
                          S,
                          Parts,
                          K extends Parts ? true : Local,
                          Light,
                          Root
                        >
                      : ValidLeaf<Input[K], Shape[K]>
                    : ValidLeaf<Input[K], Shape[K]>
    : ValidateSpecial<Input, Shape, S, Parts, Local, K, false, Root>
} & StaticConditionCheck<Input, S> &
  PlatformAliasCheck<Input>

/**
 * A written `$style`: one object, walked against the style object, or a list,
 * whose object entries are each walked against the entry type, so a misspelt
 * property in a list is reported as it is in the single form.
 */
type ValidateStyle<
  Value,
  Allowed,
  S extends TokenStyleDeclaration,
  Parts extends string,
  Local extends boolean,
  Light extends boolean,
  Root = unknown,
> = Value extends readonly unknown[]
  ? {
      [I in keyof Value]: Value[I] extends object
        ? ValidateDeclaration<
            Value[I],
            StyleEntryOf<Allowed>,
            S,
            Parts,
            Local,
            Light
          > &
            StyleVariablesCheck<Value[I], S, Root> &
            StyleBridgeCheck<Value[I], S> &
            StyleKeywordCheck<Value[I], StyleEntryOf<Allowed>>
        : unknown
    }
  : Value extends object
    ? ValidateDeclaration<
        Value,
        StyleObjectOf<Allowed>,
        S,
        Parts,
        Local,
        Light
      > &
        StyleVariablesCheck<Value, S, Root> &
        StyleBridgeCheck<Value, S> &
        StyleKeywordCheck<Value, StyleObjectOf<Allowed>>
    : Light extends true
      ? unknown
      : ValidLeaf<Value, Allowed>

/** The keys a plain shape lookup cannot validate: computed query keys,
 *  compound pseudos, and cross-part / cross-element keys. */
type ValidateSpecial<
  Input,
  Shape,
  S extends TokenStyleDeclaration,
  Parts extends string,
  Local extends boolean,
  K extends keyof Input,
  /*
   * Only for the keys the shape itself carries as patterns (query keys and
   * compound pseudos): there the authored shape checks the leaves, exactly as
   * for plain keys. Cross-part and cross-element keys are not in the shape, so
   * their leaves are always checked here.
   */
  Light extends boolean = false,
  Root = unknown,
> =
  K extends PseudoElementKey<S>
    ? K extends ShapeKeys<Shape>
      ? ValidateDeclaration<
          Input[K],
          NonNullable<Shape[K]>,
          S,
          Parts,
          Local,
          Light,
          Root
        >
      : RejectedKey<K, Shape, S, Parts>
    : K extends QueryKey
      ? ValidQueryKey<K, S, Parts, Local> extends true
        ? K extends ShapeKeys<Shape>
          ? ValidateDeclaration<
              Input[K],
              NonNullable<Shape[K]>,
              S,
              Parts,
              K extends Parts ? true : Local,
              Light,
              Root
            >
          : RejectedKey<K, Shape, S, Parts>
        : QueryKeyError<S, Parts, Local>
      : K extends ConditionExprKey
        ? [ConditionExprError<K, S>] extends [never]
          ? K extends ShapeKeys<Shape>
            ? ValidateDeclaration<
                Input[K],
                NonNullable<Shape[K]>,
                S,
                Parts,
                Local,
                Light,
                Root
              >
            : RejectedKey<K, Shape, S, Parts>
          : ConditionExprError<K, S>
        : [
              typeof CROSS_ELEMENT extends ShapeKeys<Shape> ? true : false,
              IsCrossElementKey<K, Parts, S>,
            ] extends [true, true]
          ? ValidateDeclaration<
              Input[K],
              NonNullable<Shape[typeof CROSS_ELEMENT & ShapeKeys<Shape>]>,
              S,
              Parts,
              Local,
              false,
              Root
            >
          : // Peeled with `infer`, never as `${Parts}${Pseudo}`: building that union
            // per written key would make each sheet cost parts × pseudos again.
            K extends `${infer _Part extends Parts}:${infer Rest}`
            ? `:${Rest}` extends Pseudo | InferStatePseudos<S>
              ? K extends ShapeKeys<Shape>
                ? ValidateDeclaration<
                    Input[K],
                    NonNullable<Shape[K]>,
                    S,
                    Parts,
                    K extends Parts ? true : Local,
                    false,
                    Root
                  >
                : typeof CROSS_PART extends ShapeKeys<Shape>
                  ? ValidateDeclaration<
                      Input[K],
                      NonNullable<Shape[typeof CROSS_PART]>,
                      S,
                      never,
                      Local,
                      false,
                      Root
                    >
                  : RejectedKey<K, Shape, S, Parts>
              : RejectedKey<K, Shape, S, Parts>
            : K extends `:${string}:${string}`
              ? ValidCompound<
                  K,
                  Pseudo | InferStatePseudos<S> | InferStateChannels<S>
                > extends true
                ? K extends ShapeKeys<Shape>
                  ? ValidateDeclaration<
                      Input[K],
                      NonNullable<Shape[K]>,
                      S,
                      Parts,
                      K extends Parts ? true : Local,
                      Light,
                      Root
                    >
                  : RejectedKey<K, Shape, S, Parts>
                : RejectedKey<K, Shape, S, Parts>
              : [ChannelNotDeclared<K, S>] extends [never]
                ? RejectedKey<K, Shape, S, Parts>
                : ChannelNotDeclared<K, S>

/** The condition-expression key shapes (`'@md&!lg'`), whose atoms are
 *  checked against the declared conditions. */
type ConditionExprKey =
  | `@!${string}`
  | `@${string}&${string}`
  | `@${string}|${string}`

/** An undeclared atom in a condition expression, as an error; `never` when
 *  every atom is declared (or the key is a pattern, from a builder). */
type ConditionExprError<K, S> =
  IsLiteral<K> extends true
    ? K extends `@${infer Body}`
      ? [
          FirstBadAtom<
            Body,
            keyof InferBreakpoints<S> & string,
            WidthAtomOf<S>,
            InferContainerConditions<S>
          >,
        ] extends [never]
        ? never
        : ElementKeyError<K & string, KeyVocabularyOf<S, never, never>>
      : never
    : never

type InferContainerNames<R> = R extends {
  containers?: infer C extends Record<string, Record<string, unknown>>
}
  ? keyof C & string
  : never

/** What a rejected key's errors are explained against. */
type KeyVocabularyOf<S, Parts extends string, Keys> = {
  keys: Keys
  parts: Parts
  declaredStates: InferStatePseudos<S>
  builtInStates: PseudoState | ':focus-visible' | ':focus-within'
  stateConfig: S extends { states?: infer States } ? States : {}
  media: keyof InferBreakpoints<S> & string
  containerNames: InferContainerNames<S>
  containers: InferContainerConditions<S>
  contexts: DeclaredContexts<S>
  widths: WidthAtomOf<S>
}

/** The keys of a system that are tokens (not condition config). */
type TokenConfigKeys<S> = {
  [P in keyof S]: S[P] extends AnyTokenConfig ? P : never
}[keyof S]

/** The keys of an element shape a value may be written for (not the
 *  forbidden `?: never` members). */
type WritableKeys<Shape> = {
  [P in keyof Shape]-?: [NonNullable<Shape[P]>] extends [never] ? never : P
}[keyof Shape]

/**
 * What a key the validation rejects is checked against: a `TonedError` whose
 * text names the mistake and the fix. The shape it was written against says
 * where it was written — a `$style` object (by host) or an element or a map
 * of parts — so the message can say which vocabulary applies. Reached only for
 * a rejected key.
 */
type RejectedKey<K, Shape, S, Parts extends string> = K extends string
  ? ShapeKeys<Shape> extends infer Keys
    ? '$style' extends Keys
      ? ElementKeyError<
          K,
          KeyVocabularyOf<
            S,
            Parts,
            Extract<WritableKeys<Shape>, TokenConfigKeys<S> | `$${string}`>
          >
        >
      : 'cursor' extends Keys
        ? StyleKeyError<K, Keys, 'web'>
        : 'elevation' extends Keys
          ? StyleKeyError<K, Keys, 'native'>
          : 'alignContent' extends Keys
            ? StyleKeyError<K, Keys, 'portable'>
            : ElementKeyError<K, KeyVocabularyOf<S, Parts, Keys>>
    : never
  : TonedError<'Symbol keys are not style keys'>

/** A `q.…` query key naming something the sheet does not declare. */
type QueryKeyError<
  S,
  Parts extends string,
  Local extends boolean,
> = TonedError<`This query names a part or state the sheet does not declare${Local extends true ? '' : ', or a part-less state outside a part (write q.part(name).state(name))'}. Declared parts: ${[Parts] extends [never] ? 'none' : QuoteList<Parts>}; states: ${[InferStatePseudos<S>] extends [never] ? 'none' : QuoteList<InferStatePseudos<S>>}`>

/**
 * A LEAF of a validated declaration: what a written value is checked, and
 * contextually typed, against.
 *
 * A single written value (the normal case: one literal) gets the whole allowed
 * type. That is load-bearing twice over: it is what the
 * error names, and this object is also a CONTEXTUAL type whose concrete keys
 * (a computed `q.all(…)` key, say) hide the index signatures the authored shape
 * matches the same key with — so this leaf is the only thing offering
 * `$compose` completions or keeping a nested `'sticky'` from widening to
 * `string` (see `query-keys.test-d.ts`).
 *
 * A `never` or UNION value that fits gets `unknown` instead, which avoids
 * TS2590. Every caller intersects its input with this validation
 * (`Rules & ValidateDeclaration<Rules, …>`). A generic call written INSIDE the
 * rules (a `web({ … })` helper) is contextually typed before `Rules` is
 * inferred, so the leaves it sees are not what was written but `never` or the
 * rules constraint's own value union — and returning the allowed union there
 * would make each leaf `Values & (Values | null)`: two union objects, which the
 * checker crosses member by member before reducing, with
 * `` `a/${number}` & `b/${number}` `` never reducing. A colour token with
 * `alphaChannel` has 2N members, so a leaf would cost (2N)² and cross the
 * 100,000-member limit at ~160 colours. `unknown` drops out of the
 * intersection: the cost is linear in the palette
 * (`toned-react/override-scale.test-d.ts` pins 1,000 colours), and a union
 * that does NOT fit still fails against the allowed type.
 */
type ValidLeaf<Value, Allowed> = [Value] extends [never]
  ? unknown
  : true extends IsUnion<Value>
    ? [Value] extends [Allowed]
      ? unknown
      : Allowed
    : Allowed

/** `true` when T has more than one member (distributes, so `never` → `never`). */
type IsUnion<T, U = T> = T extends unknown
  ? [U] extends [T]
    ? false
    : true
  : never

/**
 * Stylesheet input type - defines elements and cross-element selectors.
 */
export type StylesheetInput<
  S extends TokenStyleDeclaration,
  T,
  Elements extends string = PickString<ExtractElements<T>>,
  Kinds extends Partial<Record<string, ElementType | undefined>> = {},
> = {
  [K in Elements]?: AuthoredElementStyle<
    S,
    K extends keyof Kinds
      ? Kinds[K]
      : InferElementType<
          T,
          K,
          S extends { [DEFAULT_KIND]: 'view' } ? 'view' : undefined
        >
  >
} & {
  // Pre-filtered by shape: the `infer … extends Elements` match is the costly
  // part, and a plain part name can never be a cross-element key.
  [
    K in keyof T as K extends `${string}:${string}` | `${string}~${string}`
      ? IsCrossElementKey<K, Elements, S> extends true
        ? K
        : never
      : never
  ]?: ElementMap<S, Elements, DeclarationKinds<S, T, Elements, Kinds>>
} & {
  /** Target of a written cross-element key when the rules type is generic
   *  (override rules): ValidateDeclaration resolves it by key shape. */
  [CROSS_ELEMENT]?: ElementMap<
    S,
    Elements,
    DeclarationKinds<S, T, Elements, Kinds>
  >
} & {
  [
    B in (keyof InferBreakpoints<S> & string) | InferContainerConditions<S> as
      | `@${B}`
      | `@media ${B}`
  ]?: ElementMap<S, Elements, DeclarationKinds<S, T, Elements, Kinds>>
} & {
  /**
   * Condition-EXPRESSION blocks — see ConditionExprKeys for why these are
   * root-level only: `[not(cq('card').min(100))]: { Root: { … } }`. The
   * `'@container <name> <step>'` alias normalizes to `'@<name>/<step>'` at
   * every level, so the root accepts it as well.
   */
  [K in ConditionExprKeys<S> | InferContainerAliases<S>]?: ElementMap<
    S,
    Elements,
    DeclarationKinds<S, T, Elements, Kinds>
  >
} & {
  [K in QueryKey]?: ElementMap<
    S,
    Elements,
    DeclarationKinds<S, T, Elements, Kinds>
  >
} & {
  [K in keyof T as K extends QueryKey ? K : never]?: K extends QueryKey
    ? ValidQueryKey<K, S, Elements> extends true
      ? ValidateDeclaration<
          T[K],
          ElementMap<S, Elements, DeclarationKinds<S, T, Elements, Kinds>>,
          S,
          Elements
        >
      : QueryKeyError<S, Elements, false>
    : never
} & {
  /** Root-level platform blocks: whole per-element maps, filtered like `@md`. */
  [P in Platform as `@platform.${P}` | `@platform ${P}`]?: {
    [E in Elements]?: ElementStyleNew<
      S,
      Pseudo | InferStatePseudos<S>,
      keyof InferBreakpoints<S> | InferContainerConditions<S>,
      E extends keyof Kinds
        ? Kinds[E]
        : InferElementType<
            T,
            E,
            S extends { [DEFAULT_KIND]: 'view' } ? 'view' : undefined
          >,
      P,
      never,
      false
    >
  }
}

/**
 * The key validation of a stylesheet's own parts, kept OUT of
 * `StylesheetInput` and applied to the argument instead
 * (`style: T & StylesheetValidation<S, T>`).
 *
 * Inside the constraint, every part's type would be `authored shape & validation`:
 * a fresh intersection per part, which the checker reduces by materializing
 * all ~300 merged properties of the element shape — for every part of every
 * sheet (~1.5ms of check time for a two-part sheet). On the argument, a part
 * is intersected with its own written literal instead, whose properties are
 * only the keys written, while the constraint relates each part to the one
 * shared authored shape.
 */
export type StylesheetValidation<
  S extends TokenStyleDeclaration,
  T,
  Elements extends string = PickString<ExtractElements<T>>,
  Kinds extends Partial<Record<string, ElementType | undefined>> = {},
> = {
  // One pass over the keys WRITTEN: a part is walked against its authored
  // shape, a root key that addresses parts against what the root accepts.
  [K in keyof T]: string extends K
    ? // A string-keyed record (not a literal) has no names to validate.
      unknown
    : K extends Elements
      ? QueryKey extends keyof NonNullable<T[K]>
        ? // The constraint itself, which is what `T` becomes when inference
          // fails a leaf: its pattern keys would read as invalid query keys
          // and bury the real error at the wrong line.
          unknown
        : ValidateDeclaration<
            T[K],
            AuthoredElementStyle<
              S,
              K extends keyof Kinds
                ? Kinds[K]
                : InferElementType<
                    T,
                    K,
                    S extends { [DEFAULT_KIND]: 'view' } ? 'view' : undefined
                  >
            >,
            S,
            Elements,
            true,
            true,
            T
          > &
            PartCascadeCheck<T[K], S> &
            PartPairCheck<S, T[K]>
      : RootKeyValidation<S, T, K, Elements, Kinds>
} & StaticConditionCheck<T, S> &
  PlatformAliasCheck<T>

/**
 * The ROOT keys that address parts: condition blocks (`'@md'`, `'@media md'`,
 * `'@container …'`, condition expressions, `'@platform web'`) and
 * cross-element keys (`'Root:hover'`, `'Root~:open'`). The constraint only
 * relates their values, and a relation does not reject unknown keys, so a
 * typo'd token inside `'@md': { Root: { … } }` and a cross key naming a part
 * the sheet does not have would both be silently accepted. A cross key that is
 * not `<part><state>` is rejected outright; a condition block's parts are
 * walked like the parts themselves (the constraint still checks the
 * values). A `'@…'` key the root shape does not declare stays open (see
 * type-constraints.test-d.ts); query keys have their own member in
 * StylesheetInput.
 */
type RootKeyValidation<
  S extends TokenStyleDeclaration,
  T,
  K extends keyof T,
  Elements extends string,
  Kinds extends Partial<Record<string, ElementType | undefined>>,
> = K extends QueryKey
  ? unknown
  : QueryKey extends keyof T
    ? unknown // the constraint itself (inference failed): nothing to walk
    : K extends `@${string}`
      ? K extends ShapeKeys<StylesheetInput<S, T, Elements, Kinds>>
        ? [
            K extends ConditionExprKey ? ConditionExprError<K, S> : never,
          ] extends [never]
          ? ValidateDeclaration<
              T[K],
              NonNullable<StylesheetInput<S, T, Elements, Kinds>[K]>,
              S,
              Elements,
              false,
              true,
              T
            > &
              RootPairCheck<S, K, T[K]>
          : ConditionExprError<K, S>
        : unknown
      : K extends `${string}:${string}` | `${string}~${string}`
        ? IsCrossElementKey<K, Elements, S> extends true
          ? ValidateDeclaration<
              T[K],
              ElementMap<S, Elements, DeclarationKinds<S, T, Elements, Kinds>>,
              S,
              Elements,
              false,
              true,
              T
            >
          : [RelationNotDeclared<K, Elements, S>] extends [never]
            ? RejectedKey<
                K,
                ElementMap<
                  S,
                  Elements,
                  DeclarationKinds<S, T, Elements, Kinds>
                >,
                S,
                Elements
              >
            : RelationNotDeclared<K, Elements, S>
        : unknown

// =============================================================================
// Variant Selector Types
// =============================================================================

import type {
  ExtractNamedStyles,
  NamedStyleKey,
  VariantKey,
  VariantSelector,
} from '../stylesheet/variantSelector.ts'

export type { VariantSelector, VariantKey, NamedStyleKey, ExtractNamedStyles }

/** Annotate the variant callback parameter to infer both its schema and rules. */
export type Variants<
  Mods extends { [K in keyof Mods]: string | number | boolean },
> = VariantSelector<{ [K in keyof Mods]: Mods[K] }>

/**
 * A single selector segment for a key-value pair.
 * For booleans: generates [key], [key=true], [key=false]
 * For strings/numbers: generates [key=value]
 */
type SingleSelector<K extends string, V> = V extends boolean
  ? `[${K}]` | `[${K}=true]` | `[${K}=false]`
  : V extends string | number
    ? `[${K}=${V}]`
    : never

/**
 * Union of all valid single selectors for a Mods type.
 */
type AllSingleSelectors<Mods extends ModType> = {
  [K in keyof Mods]: K extends string
    ? SingleSelector<K, Exclude<Mods[K], undefined>>
    : never
}[keyof Mods]

/**
 * All valid 2-segment selectors (all permutations).
 */
type TwoSegmentSelector<Mods extends ModType> = {
  [K1 in keyof Mods]: K1 extends string
    ? {
        [K2 in Exclude<keyof Mods, K1>]: K2 extends string
          ? `${SingleSelector<K1, Exclude<Mods[K1], undefined>>}${SingleSelector<K2, Exclude<Mods[K2], undefined>>}`
          : never
      }[Exclude<keyof Mods, K1>]
    : never
}[keyof Mods]

/**
 * All valid 3-segment selectors (all permutations).
 */
type ThreeSegmentSelector<Mods extends ModType> = {
  [K1 in keyof Mods]: K1 extends string
    ? {
        [K2 in Exclude<keyof Mods, K1>]: K2 extends string
          ? {
              [K3 in Exclude<keyof Mods, K1 | K2>]: K3 extends string
                ? `${SingleSelector<K1, Exclude<Mods[K1], undefined>>}${SingleSelector<K2, Exclude<Mods[K2], undefined>>}${SingleSelector<K3, Exclude<Mods[K3], undefined>>}`
                : never
            }[Exclude<keyof Mods, K1 | K2>]
          : never
      }[Exclude<keyof Mods, K1>]
    : never
}[keyof Mods]

/**
 * Union of all valid variant selectors (1, 2, or 3 segments).
 */
type AllVariantSelectors<Mods extends ModType> =
  | AllSingleSelectors<Mods>
  | TwoSegmentSelector<Mods>
  | ThreeSegmentSelector<Mods>

/**
 * Legacy variants input - maps variant selectors to element styles.
 * @deprecated Use callback-based variants API instead
 */
export type VariantsInput<
  S extends TokenStyleDeclaration,
  Elements extends string,
  Mods extends ModType,
> = {
  [K in AllVariantSelectors<Mods>]?: ElementMap<S, Elements>
}

// =============================================================================
// Callback-based Variants API
// =============================================================================

/**
 * Style definition for an element within a variant, with compose support
 */
export type VariantElementStyle<
  S extends TokenStyleDeclaration,
  Elements extends string,
  Kind extends ElementType | undefined = undefined,
  // Kept for compatibility; the shape does not depend on it (see
  // AuthoredElementStyle), so every sheet shares one part shape per kind.
  _AllParts extends string = Elements,
  Host extends Platform | undefined = undefined,
> = AuthoredElementStyle<S, Kind, never, Host> & {
  $kind?: never
  $$type?: never
  /** Compose styles from other elements */
  $compose?: Elements | readonly Elements[]
}

/** Compatibility type name for a reusable variant-rule fragment. */
export type NamedStyleDef<
  S extends TokenStyleDeclaration,
  Elements extends string,
  Kinds extends Record<Elements, ElementType | undefined> = Record<
    Elements,
    undefined
  >,
> = VariantStyleDef<S, Elements, string, Kinds>

/**
 * Variant style definition - can compose named styles and define element styles
 */
export type VariantConditions<
  S extends TokenStyleDeclaration,
  // Cross-element keys are matched by IsCrossElementKey, not listed here.
  _Elements extends string,
> =
  | `@${keyof InferBreakpoints<S> & string}`
  | `@media ${keyof InferBreakpoints<S> & string}`
  | `@${InferContainerConditions<S>}`
  | InferContainerAliases<S>
  | ConditionExprKeys<S>
  | QueryKey

export type VariantStyleDef<
  S extends TokenStyleDeclaration,
  Elements extends string,
  Named extends string,
  Kinds extends Record<Elements, ElementType | undefined> = Record<
    Elements,
    undefined
  >,
  Host extends Platform | undefined = undefined,
> = {
  /** Compose styles from named style definitions */
  $compose?: Named | readonly Named[]
} & {
  [E in Elements]?: VariantElementStyle<
    S,
    ComposableParts<Kinds, E>,
    Kinds[E],
    Elements,
    Host
  >
} & {
  [K in VariantConditions<S, Elements>]?: VariantStyleDef<
    S,
    Elements,
    Named,
    Kinds,
    Host
  >
} & {
  /** Target of a written cross-element key (see IsCrossElementKey). */
  [CROSS_ELEMENT]?: VariantStyleDef<S, Elements, Named, Kinds, Host>
} & {
  [P in Platform as `@platform.${P}` | `@platform ${P}`]?: Host extends Platform
    ? P extends Host
      ? VariantStyleDef<S, Elements, Named, Kinds, P>
      : never
    : VariantStyleDef<S, Elements, Named, Kinds, P>
}

/**
 * Infer the result type of a variants callback
 */
export type VariantsCallbackResult<
  S extends TokenStyleDeclaration,
  Elements extends string,
  R,
> = {
  [K in keyof R]: VariantStyleDef<S, Elements, ExtractNamedStyles<R>>
}

/** Editor vocabulary omits forbidden optional-never fields; validation keeps
 * the original shape so aliases and nonliteral objects remain checked. */
type VariantEditorShape<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? {
        [
          K in keyof T as [NonNullable<T[K]>] extends [never] ? never : K
        ]: K extends QueryKey ? T[K] : VariantEditorShape<T[K]>
      }
    : T extends null | undefined
      ? T
      : // A leaf's VALUE vocabulary comes from the validation intersected
        // alongside (ValidLeaf); offering the token union here as well
        // would cross the two unions member by member in every contextual leaf
        // type. (`undefined` stays: an optional nested block is `X |
        // undefined`, and `unknown` there would swallow `X` itself.)
        unknown

/**
 * One part's editor vocabulary inside a variant rule: the authored element
 * shape minus its static metadata (`$kind`/`$$type` cannot be restated in a
 * variant) and minus forbidden never-valued members.
 *
 * Built from the system, the part's kind and the host ONLY, so it is
 * instantiated once per system and shared by every sheet. Mapping the sheet's
 * own `VariantStyleDef` instead would re-resolve every token of every part for
 * each `.variants()` call (~130k instantiations for a five-part sheet).
 */
type VariantEditorElement<
  S extends TokenStyleDeclaration,
  Kind extends ElementType | undefined,
  Host extends Platform | undefined,
> = VariantEditorTop<AuthoredElementStyle<S, Kind, never, Host>>

type VariantEditorTop<T> = {
  [
    K in keyof T as K extends '$kind' | '$$type'
      ? never
      : [NonNullable<T[K]>] extends [never]
        ? never
        : K
  ]: K extends QueryKey ? T[K] : VariantEditorShape<T[K]>
}

/**
 * The contextual (editor) shape of one variant rule — and, with no named
 * fragments, of an override's rules; see VariantEditorElement. Only the
 * vocabulary lives here: what is VALID is decided by ValidateDeclaration
 * against the full rules type.
 */
export type VariantEditorDef<
  S extends TokenStyleDeclaration,
  Elements extends string,
  Named extends string,
  Kinds extends Record<Elements, ElementType | undefined>,
  Host extends Platform | undefined = undefined,
> = ([Named] extends [never]
  ? unknown
  : {
      $compose?: Named | readonly Named[]
    }) & {
  [E in Elements]?: VariantEditorElement<S, Kinds[E], Host> & {
    $compose?: ComposableParts<Kinds, E> | readonly ComposableParts<Kinds, E>[]
  }
} & {
  [K in VariantConditions<S, Elements>]?: VariantEditorDef<
    S,
    Elements,
    Named,
    Kinds,
    Host
  >
} & {
  [
    P in Platform as Host extends Platform
      ? P extends Host
        ? `@platform.${P}` | `@platform ${P}`
        : never
      : `@platform.${P}` | `@platform ${P}`
  ]?: VariantEditorDef<S, Elements, Named, Kinds, P>
}

/** Explicit constructor for excess-key checking inside callback return values. */
export type CheckedVariantRules<
  S extends TokenStyleDeclaration,
  Elements extends string,
  Input,
  Kinds extends Record<Elements, ElementType | undefined> = Record<
    Elements,
    undefined
  >,
  Mods extends ModType = ModType,
> = {
  [K in keyof Input]: ValidateDeclaration<
    Input[K],
    VariantStyleDef<
      S,
      Elements,
      ExtractNamedStyles<Input>,
      Kinds,
      K extends `@platform${'.' | ' '}${infer Host extends Platform}`
        ? Host
        : undefined
    >,
    S,
    Elements
  > &
    (K extends QueryKey
      ? ValidQueryKey<K, S, Elements> extends true
        ? unknown
        : never
      : K extends string
        ? string extends K
          ? unknown
          : K extends
                | NamedStyleKey<string>
                | VariantConditions<S, Elements>
                | `@platform.${Platform}`
                | `@platform ${Platform}`
            ? unknown
            : IsCrossElementKey<K, Elements, S> extends true
              ? unknown
              : ValidVariantKey<K, Mods> extends true
                ? unknown
                : TonedError<`'${K}' is not a variant selector of the declared axes, a part, a condition or a named fragment: write it as [$.<axis>(value)]. Axes: ${[keyof Mods & string] extends [never] ? 'none' : string extends keyof Mods ? 'any' : QuoteList<keyof Mods>}; parts: ${QuoteList<Elements>}`>
        : never)
}

/** Callback form of `.variants()`: receives the variant selector and query builder. */
export type VariantsCallback<
  S extends TokenStyleDeclaration,
  Elements extends string,
  Mods extends ModType,
  Kinds extends Record<Elements, ElementType | undefined> = Record<
    Elements,
    undefined
  >,
> = (
  $: VariantSelector<Mods>,
  q: QueryBuilder<S, Elements>,
) => Record<string, VariantStyleDef<S, Elements, string, Kinds>>

/**
 * Stylesheet with variants() method for adding conditional styles.
 */
export interface StylesheetWithVariants<
  S extends TokenStyleDeclaration,
  Elements extends string,
  /** The axes declared so far. `extend` reads them from the sheet's own
   * type, so this only keeps the parameter list stable for its callers. */
  _Mods extends ModType = never,
  Kinds extends Record<Elements, ElementType | undefined> = Record<
    Elements,
    undefined
  >,
  _Defaults extends object = {},
> {
  /**
   * Define variants with a reusable selector annotation. The declared parts
   * supply query and style completions; inferred rules receive exact-key checks.
   *
   * @example
   * ```ts
   * type Mods = { size?: 's' | 'm'; variant: 'accent' | 'quiet' }
   * stylesheet.variants(($: Variants<Mods>, q) => ({
   *   [$.size('s').variant('accent')]: {
   *     Root: { padding: 2, [q.media('md')]: { padding: 4 } },
   *   },
   * }))
   * ```
   */
  variants<
    M extends ModType,
    const Rules extends Record<string, unknown>,
    const D extends Partial<M> = {},
  >(
    callback: (
      $: VariantSelector<M>,
      q: QueryBuilder<S, Elements>,
    ) => EditorOnly<
      | Rules
      | Record<
          string,
          VariantEditorDef<
            S,
            Elements,
            ExtractNamedStyles<NoInfer<Rules>>,
            Kinds
          >
        >,
      Rules
    > &
      CheckedVariantRules<S, Elements, NoInfer<Rules>, Kinds, M>,
    options?: {
      defaults: D & {
        [K in keyof D]: K extends keyof M ? Exclude<M[K], undefined> : never
      }
    },
  ): Stylesheet<S, Kinds, M, D> &
    StylesheetWithVariants<S, Elements, M, Kinds, D>

  // Explicit legacy type arguments opt into this compatibility signature.
  // Inferred callbacks must not fall through after a checked-overload error.
  variants<M extends ModType = never>(
    callback: [M] extends [never]
      ? never
      : VariantsCallback<S, Elements, NoInfer<M>, Kinds>,
  ): Stylesheet<S, Kinds, M> & StylesheetWithVariants<S, Elements, M, Kinds>

  /**
   * Define variants using an object (legacy API)
   * @deprecated Use callback-based API for better type safety
   */
  variants<M extends ModType>(
    variants: VariantsInput<S, Elements, M>,
  ): Stylesheet<S, Kinds, M> & StylesheetWithVariants<S, Elements, M, Kinds>

  /*
   * The checked signature again, LAST, and written out rather than through an
   * alias (an alias for its callback cost ~215k instantiations across this
   * package's tests). When no overload matches, the compiler reports only the
   * last one's error, and this copy's explains the mistake (an unknown variant
   * key names `[$.<axis>(value)]`, an unknown part names the declared ones)
   * where the legacy object form's said "index signature is missing". Moving
   * the checked signature itself below the legacy ones would let them type
   * the callback first, which widens its literals (`gap: 2` to `number`). A
   * valid call still resolves to the first signature, so this copy is only
   * reached on an error.
   */
  variants<
    M extends ModType,
    const Rules extends Record<string, unknown>,
    const D extends Partial<M> = {},
  >(
    callback: (
      $: VariantSelector<M>,
      q: QueryBuilder<S, Elements>,
    ) => EditorOnly<
      | Rules
      | Record<
          string,
          VariantEditorDef<
            S,
            Elements,
            ExtractNamedStyles<NoInfer<Rules>>,
            Kinds
          >
        >,
      Rules
    > &
      CheckedVariantRules<S, Elements, NoInfer<Rules>, Kinds, M>,
    options?: {
      defaults: D & {
        [K in keyof D]: K extends keyof M ? Exclude<M[K], undefined> : never
      }
    },
  ): Stylesheet<S, Kinds, M, D> &
    StylesheetWithVariants<S, Elements, M, Kinds, D>

  /**
   * Derive a new stylesheet whose rules sit above this one's, variants
   * included: what the extension says wins. It restyles the parts the sheet
   * has; a part it does not have is an error, so a typo cannot pass. A value
   * of `null` removes an inherited one. The rules may be a callback over the
   * sheet's query builder, and the optional second argument adds variant
   * rules over the axes the sheet already has.
   *
   * The same derived sheet restyles a subtree when given to `StyleOverrides`.
   *
   * @example
   * ```ts
   * const primary = base.extend({ container: { bgColor: 'action' } })
   * ```
   */
  extend<
    This extends object,
    const Rules extends Record<string, unknown>,
    const Variants extends Record<string, unknown> = {},
  >(
    this: This,
    rules: ExtensionRules<This, Rules>,
    variants?: ExtensionVariants<This, Variants>,
  ): This
}

/**
 * The runtime object `[SYMBOL_INIT]` hands back — structurally the public surface
 * of the `Base` engine. Declared structurally rather than importing `Base` so the
 * types module stays free of a cycle back into the implementation.
 */
export type StylesheetInstance = {
  matchStyles(): void
  getCurrentStyle(key: string): unknown
  applyState(modsState: unknown, context?: unknown): void
  applyElementStyles(context?: unknown): void
  reapplyInteraction(elementKey: string, el: unknown): void
  elementDescriptors(): Array<{ key: string; type?: ElementType }>
}

/**
 * Final stylesheet type - provides element accessors and variant support.
 */
export type Stylesheet<
  S extends TokenStyleDeclaration,
  T extends Record<string, ElementType | undefined>,
  M extends ModType = never,
  Defaults extends object = {},
> = {
  [key in keyof T]: ReturnType<TFun<S>>
} & StylesheetMetadata<S, T, M, Defaults>

/** Named metadata boundary keeps exported inferred sheets declaration-emittable. */
export interface StylesheetMetadata<
  S extends TokenStyleDeclaration,
  T extends Record<string, ElementType | undefined>,
  M extends ModType = never,
  Defaults extends object = {},
> {
  /** @internal */
  [SYMBOL_REF]: TokenSystem<S>
  /**
   * @internal
   *
   * Returns the live `Base` instance, not a bare record: the element accessors
   * are defined on its prototype, and callers (useStyles, the benches) also
   * reach for matchStyles / applyState / getCurrentStyle on it. Typing this as
   * only the element map would hide that.
   */
  [SYMBOL_INIT]: (
    config: Config,
    modState?: M,
  ) => StylesheetInstance & {
    [key in keyof T]: ReturnType<TFun<S>>
  }
  /** @internal - prevents type collapse */
  [_internalBrand]?: never

  /**
   * @internal — carries S/T/M so `useStyles` can recover them.
   *
   * Needed because `variants()` and `extend()` return a type that references
   * StylesheetWithVariants, which references them back. That self-reference
   * defeats `X extends Stylesheet<any, any, infer M>`: the match silently fails,
   * InferMods resolves to `never`, and the variant-state argument types out of
   * existence ("Expected 1 arguments, but got 2"). A phantom property is a plain,
   * directly-inferable position, so it survives.
   *
   * A plain property rather than a symbol key: `declare const … unique symbol`
   * has no runtime value, so consumers cannot import it under
   * verbatimModuleSyntax. Optional and never assigned — type domain only.
   */
  readonly __toned__?: { system: S; elements: T; mods: M; defaults: Defaults }
}

/**
 * Pre-variants stylesheet - returned from stylesheet() before .variants() is called.
 */
export type PreVariantsStylesheet<
  S extends TokenStyleDeclaration,
  T extends Record<string, ElementType | undefined>,
  Elements extends string,
> = Stylesheet<S, T, never> &
  StylesheetWithVariants<
    S,
    Elements,
    never,
    { [E in Elements]: E extends keyof T ? T[E] : undefined }
  >

/**
 * Stylesheet factory function type.
 */
export type StylesheetType<S extends TokenStyleDeclaration> = <
  // `const`: without it an element's `$$type: 'view'` literal widens to
  // string during inference and the token constraint silently never applies.
  const T extends StylesheetInput<S, T>,
>(
  // The callback returns a naked `T` and is validated through a separate
  // `NoInfer` signature: validating its return inline stops TypeScript
  // before 7 from inferring any parts from a query-builder callback.
  style:
    | (((q: QueryBuilder<S>) => T) &
        NoInfer<(q: QueryBuilder<S>) => StylesheetValidation<S, T>>)
    | (T & NoInfer<StylesheetValidation<S, T>>),
) => PreVariantsStylesheet<
  S,
  /*
   * Element name → the ELEMENT TYPE it declared, and nothing more.
   *
   * `extend` reads this to type its rules, and it needs two things
   * from each element: that the name exists, and which `$$type` constrains
   * its tokens. It reconstructs `AuthoredElementStyle` from those on demand,
   * so the two surfaces cannot drift while the brand stays small — recording
   * the full authored type per element instead would push the biggest sheets
   * past what tsc will serialize (TS7056), forcing them to be exported with
   * their typing erased.
   */
  {
    [K in PickString<ExtractElements<T>>]: InferElementType<
      T,
      K,
      S extends { [DEFAULT_KIND]: 'view' } ? 'view' : undefined
    >
  },
  PickString<ExtractElements<T>>
>

// Forward reference for TokenSystem (defined in system.ts)
import type {
  ExtensionRules,
  ExtensionVariants,
} from '../stylesheet/extension.ts'
import type { TokenSystem } from './system.ts'
