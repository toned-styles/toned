/**
 * @toned/core - Token-based styling system
 *
 * @module @toned/core
 */

export type {
  LayoutContext,
  LogicalLength,
  PortableColor,
  ThemeReference,
} from './core/values.ts'
export { dp, percent, rgba, themeRef } from './core/values.ts'
export type {
  GridArea,
  GridDefinition,
  GridInput,
  GridPlacement,
  GridTrack,
} from './grid/index.ts'
export { defineGrid, fr } from './grid/index.ts'
export type { TonedTypeRegistry } from './registry.ts'
export type {
  EditorMode,
  EditorModeProbe,
  EditorOnly,
} from './types/editor-mode.ts'
export type { TonedError } from './types/errors.ts'
export {
  type DerivationStep,
  derivationOf,
  derivationSteps,
} from './stylesheet/derivations.ts'
export {
  type ExtensionRules,
  type ExtensionVariants,
  type NullableOverride,
  type OverrideRulesContext,
  type OverrideSheetRules,
  type OverrideSheetVariantRules,
  type OverrideVariantContext,
} from './stylesheet/extension.ts'
export type { SystemDefinition, SystemOptions } from './system/definers.ts'
export type {
  Palette,
  PaletteConfig,
  ThemeMeta,
  ThemeValue,
  TokenSystem,
} from './system/index.ts'
// System definition and configuration
export {
  defineAnimations,
  defineConfig,
  definePalette,
  defineSystem,
  defineToken,
  defineUnit,
  getConfig,
  setConfig,
  withTargets,
} from './system/index.ts'
export type { QueryBuilder } from './system/queries.ts'
export type { QueryKey } from './system/query-key.ts'
export type {
  SystemTheme,
  ThemeContract,
  ThemeTokenFactory,
} from './system/theme-types.ts'
export { defineTokenFor } from './system/theme-types.ts'
// Re-export types for convenience
// Type-only brands, exported so downstream declaration emission can name a
// stylesheet's inferred type across package boundaries (TS4023 otherwise).
export type {
  _internalBrand,
  _symInit,
  _symRef,
  AnimationDefinition,
  AnimationInput,
  AnimationKeyframeOffset,
  AnimationKeyframes,
  AuthoredElementStyle,
  Breakpoints,
  BridgeConfig,
  Config,
  DefaultSystemKind,
  ElementStyleNew,
  ElementType,
  HostConditions,
  ModType,
  Platform,
  PreVariantsStylesheet,
  Pseudo,
  ResolveContext,
  ResolvedTokenStyle,
  Stylesheet,
  StylesheetInput,
  StylesheetInstance,
  StylesheetMetadata,
  StylesheetType,
  StylesheetWithVariants,
  TokenConfig,
  TokenStyle,
  TokenStyleDeclaration,
  TokenStyleWithSelectors,
  Tokens,
  TokenTypeConfig,
  VariantSelector,
  Variants,
} from './types/index.ts'
// Re-export only public symbols (SYMBOL_INIT needed by toned-react)
export { SYMBOL_INIT } from './types/index.ts'
export type {
  InlineSafeStyle,
  StyleListEntry,
  StyleOf,
  StyleValue,
  SystemTargets,
  Target,
  Targeted,
  TargetsOf,
} from './types/targets.ts'
export type {
  NamespacedVariables,
  StyleVariablesCheck,
  VariableNames,
} from './types/variables.ts'
export type {
  KeywordGrammars,
  Keywords,
  StyleKeywordCheck,
} from './types/keywords.ts'
export type {
  NativeInlineStyle,
  PlatformStyle,
  PortableInlineStyle,
  ShapePaint,
  PortableTokenStyle,
  WebInlineStyle,
} from './types/style.ts'
export { alpha, DEFAULT_ALPHA_STEPS } from './utils/alpha.ts'
export { bridgeVarName } from './utils/css.ts'
export {
  compileWebRules,
  isWebRules,
  type WebRuleStyle,
  type WebRules,
  type WEB_RULES,
  webRules,
} from './web/rules.ts'
