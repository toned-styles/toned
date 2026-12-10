/** Immutable semantic compilation, portable resolution, and development provenance. */

export type {
  CompiledPlan,
  DeclarationOperation,
  DeclarationOrigin,
  Fact,
  Facts,
  Predicate,
  ResolvedOperation,
  ShadowDiagnostic,
} from './plan.ts'
export {
  compilePlan,
  compileRules,
  explain,
  foldOperations,
  resolvePlan,
} from './plan.ts'
export type {
  LayoutContext,
  LogicalLength,
  PortableColor,
  ThemeReference,
} from './values.ts'
export { dp, percent, rgba, themeRef } from './values.ts'
export type { Shorthand } from './shorthands.ts'
export { SHORTHANDS } from './shorthands.ts'
export type { PseudoElementSpec } from './pseudo-elements.ts'
export {
  PSEUDO_ELEMENTS,
  pseudoElementByKey,
  pseudoElementState,
} from './pseudo-elements.ts'
