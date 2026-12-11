/**
 * System definition and configuration.
 *
 * @module system
 */

export { alpha } from '../utils/alpha.ts'
export {
  animationOf,
  keyframeOffsets,
  REDUCED_MOTION_QUERY,
  reducedMotionFrame,
} from './animations.ts'
export type { AnimationFrame, NativeAnimation } from './animations.ts'
export type { ContextDeclaration, Contexts } from './contexts.ts'
export type { StateDeclaration, StateRelation } from './states.ts'
export { defineConfig, getConfig, setConfig } from './config.ts'
export type { TokenSystem } from './definers.ts'
export {
  defineAnimations,
  defineSystem,
  defineToken,
  defineUnit,
  withTargets,
} from './definers.ts'
export type {
  Palette,
  PaletteConfig,
  ThemeMeta,
  ThemeValue,
} from './palette.ts'
// Documented in the README: namespaces a generated palette for a system id.
export { namespaceCss } from './namespace.ts'
export { definePalette } from './palette.ts'
export type { QueryBuilder } from './queries.ts'
export type { QueryKey } from './query-key.ts'
export { createQueries } from './queries.ts'
export type {
  SystemTheme,
  ThemeContract,
  ThemeTokenFactory,
} from './theme-types.ts'
export { defineTokenFor } from './theme-types.ts'
