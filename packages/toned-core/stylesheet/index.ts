/**
 * Stylesheet creation and management.
 *
 * @module stylesheet
 */

export type { Variants } from '../types/stylesheet.ts'

export {
  createLiveStyle,
  isLiveStyle,
  type LiveStyle,
  type LiveStyleValues,
} from './live.ts'
export { initMedia } from './media.ts'
export {
  defineReactNativeHost,
  type NativeHostAdapter,
  type NativePatch,
  nativeHostAdapter,
  registerNativeHost,
} from './native-host.ts'
export {
  type DerivationStep,
  derivationOf,
  derivationSteps,
} from './derivations.ts'
export {
  type ExtensionRules,
  type ExtensionVariants,
  type NullableOverride,
  type OverrideRulesContext,
  type OverrideSheetRules,
  type OverrideSheetVariantRules,
  type OverrideVariantContext,
} from './extension.ts'
export { getStylesheetPlan, stylesheetParts } from './plans.ts'
export { StyleMatcher } from './StyleMatcher.ts'
export { Base, createStylesheet } from './StyleSheet.ts'
export { unitlessNumbers } from './unitlessNumbers.ts'
export {
  type StylesheetVariants,
  stylesheetVariantCombinations,
  stylesheetVariants,
  type VariantCombination,
  type VariantCombinationOptions,
} from './variants.ts'
export {
  createVariantSelector,
  type ExtractNamedStyles,
  getNamedStyleName,
  isNamedStyleKey,
  isNoneValue,
  type NamedStyleKey,
  type VariantBuilder,
  type VariantKey,
  type VariantSelector,
} from './variantSelector.ts'
