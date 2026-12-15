import { compilePlan } from '../core/plan.ts'
import { pseudoMarker } from '../core/pseudo-elements.ts'
import { assertThemeSides, generateThemes } from '../dom/themes.ts'
import { getStylesheetPlan } from '../stylesheet/plans.ts'
import type { SystemOptions } from '../system/definition.ts'
import { ownerOf } from '../system/owner.ts'
import { assertDeclaredWidths } from '../system/widths.ts'
import type { TokenStyleDeclaration, TokenSystem } from '../types/index.ts'
import { cssVariableTokens } from '../utils/css-variable-tokens.ts'
import { resolvePlatformKeys } from '../utils/platform.ts'
import { warnOnce } from '../utils/warn.ts'
import { collectWebRules } from '../web/collect.ts'
import { warnWebRules } from '../web/deprecation.ts'
/** Build-only CSS generation. This entry imports no DOM injector or React hook. */
import { generateArtifact } from './artifact.ts'
import type { BuildArtifact } from './manifest.ts'
import { fingerprint } from './manifest.ts'
import { compileParts, foldableAtoms } from './parts.ts'
import { collectSubset } from './subset.ts'

export { generate } from '../dom/generate.ts'
export type { GeneratePaletteOptions } from '../dom/palette.ts'
export { generatePalette } from '../dom/palette.ts'
export type { GenerateThemesOptions } from '../dom/themes.ts'
export { generateThemes } from '../dom/themes.ts'
export type { BuildArtifact, BuildManifest } from './manifest.ts'
export { assertBuildArtifact, assertManifestConditions } from './manifest.ts'
export type { BuildSubset } from './subset.ts'

/** The names of the animations a system declares (`conditions.animations`). */
type DeclaredAnimation<S> = S extends { readonly animations?: infer A }
  ? keyof NonNullable<A> & string
  : never

/** The animations a subset build keeps by name, each one the system
 *  declares, sorted and without repeats. */
function keptAnimations(
  declaration: TokenStyleDeclaration,
  names: readonly string[] | undefined,
): readonly string[] {
  if (!names?.length) return []
  const declared = Object.keys(declaration.animations ?? {})
  for (const name of names)
    if (!declared.includes(name))
      throw new Error(
        `Toned build: subset animation '${name}' is not one the system declares; its animations: ${declared.join(', ') || 'none'}`,
      )
  return Object.freeze([...new Set(names)].sort())
}

/**
 * Build a system's CSS and manifest from its declaration alone. No stylesheet
 * is read: every condition a sheet may use (named media and container steps,
 * declared `widths`, states) is declared by the system, so adding, editing or
 * deleting a sheet changes no output.
 */
export function buildStyles<S extends TokenStyleDeclaration>(
  system: TokenSystem<S>,
  options: {
    /**
     * @deprecated The build no longer reads sheets for conditions; a sheet's
     * width thresholds are declared in `conditions.widths`. Sheets are read
     * only for the deprecated `$webRules` extension; without one, this option
     * changes nothing and warns in development.
     */
    sheets?: readonly object[]
    /**
     * @deprecated Ad-hoc atoms come from the system's `conditions.widths`.
     * Each listed atom must be declared there (an undeclared one throws,
     * naming where to declare it); a declared one changes nothing.
     */
    conditions?: readonly string[]
    scope?: string
    layer?: string
    systemId?: string
    /**
     * Themes declared by the system are written as custom properties, the
     * first declared as the default. Name another default, or pass `false`
     * to deliver theme values yourself.
     */
    themes?: false | { default?: string }
    /**
     * Write only the token values and pseudo element fields these sheets
     * use, instead of every one the system declares. The manifest records
     * the subset, and a renderer bound to it refuses a sheet (or inline
     * token object) that needs anything else, so a sheet missing from the
     * list fails loudly instead of rendering unstyled.
     *
     * `animations` names system animations whose keyframes the build keeps
     * though no listed sheet plays them: plain CSS outside the sheets plays
     * them by their keyframes name (`<id>-toned_<name>`). Only the keyframes
     * and their reduced-motion forms are kept, not the animation's class.
     */
    subset?: {
      sheets: readonly object[]
      animations?: readonly DeclaredAnimation<S>[]
    }
  } = {},
): BuildArtifact {
  if (options.conditions?.length) {
    const declared = system.system as SystemOptions
    assertDeclaredWidths(
      options.conditions,
      declared.widths,
      declared.containers,
    )
    warnOnce(
      'build-conditions',
      'Toned deprecated: buildStyles({ conditions }) no longer changes the output; the build emits the widths the system declares in conditions.widths. Remove the option.',
    )
  }
  const extensions = new Map<string, string>()
  for (const sheet of options.sheets ?? []) {
    const plan = getStylesheetPlan(sheet)
    if (plan.ref !== ownerOf(system))
      throw new Error('Toned build: stylesheet belongs to a different system')
    const rules = resolvePlatformKeys(plan.rules, 'web')
    for (const [name, css] of collectWebRules(
      rules,
      system.id ?? 'legacy',
      options.scope,
    )) {
      if (extensions.has(name) && extensions.get(name) !== css)
        throw new Error('Toned: webRules content identity collision')
      extensions.set(name, css)
    }
  }
  if (extensions.size) warnWebRules()
  else if (options.sheets?.length)
    warnOnce(
      'build-sheets',
      'Toned deprecated: buildStyles({ sheets }) no longer changes the output: the build reads only the system declaration (declare width thresholds in conditions.widths). Sheets are read only for the deprecated $webRules extension; remove the option.',
    )
  const systemId = system.id ?? 'legacy'
  if (options.systemId !== undefined && options.systemId !== systemId)
    throw new Error(
      'Toned build: systemId must match the runtime system namespace',
    )
  const sheets = options.subset?.sheets.map((sheet) => {
    if (getStylesheetPlan(sheet).ref !== ownerOf(system))
      throw new Error(
        'Toned build: subset stylesheet belongs to a different system',
      )
    return { sheet, plan: compilePlan(system, sheet, 'web') }
  })
  const kept = keptAnimations(system.system, options.subset?.animations)
  const collected =
    sheets &&
    collectSubset(
      system.system,
      sheets.map(({ plan }) => plan),
      !!system.id,
    )
  const uses =
    collected && kept.length
      ? Object.freeze({ ...collected, animations: kept })
      : collected
  const generated = generateArtifact(system.system, {
    scope: options.scope,
    layer: options.layer,
    systemId: system.id,
    ...(uses ? { subset: uses } : {}),
  })
  // A part carries the atoms its element would: they are read from the CSS
  // the subset writes (build/parts.ts).
  const parts =
    sheets &&
    compileParts(
      system,
      sheets,
      cssVariableTokens(),
      options.scope,
      foldableAtoms(generated.css),
    )
  // An atom no element renders alone needs no rule of its own: compiled
  // parts carry it, or write it in a condition's native rule. A plan whose
  // combinations the cap cut may render any of its atoms on the element.
  const carried = new Set<string>()
  if (uses && parts) {
    const namespace = system.id ? `${system.id}--` : ''
    const key = (name: string) =>
      name.startsWith(namespace) ? name.slice(namespace.length) : name
    const loose = new Set([
      ...[...parts.loose].map(key),
      ...collectSubset(system.system, parts.capped, !!system.id).atoms,
    ])
    for (const atom of uses.atoms) if (!loose.has(atom)) carried.add(atom)
  }
  // A pseudo element field only compiled parts set needs no generic rule:
  // their own rules draw it, and the element carries no channel for it.
  const drawn = new Set<string>()
  if (uses && parts) {
    const namespace = system.id ? `${system.id}--` : ''
    const kept = new Set(
      [...parts.loose].map((name) =>
        name.startsWith(namespace) ? name.slice(namespace.length) : name,
      ),
    )
    const capped = new Set(
      collectSubset(system.system, parts.capped, !!system.id).pseudoElements,
    )
    for (const entry of uses.pseudoElements) {
      const [name = '', field = '', keyword] = entry.split(':')
      if (keyword !== undefined || capped.has(entry)) continue
      const marker = pseudoMarker(name, field)
      if (!kept.has(marker)) drawn.add(entry)
    }
  }
  // A state toggle no rule reads is a rule every styled element tries:
  // a compiled part writes its condition natively instead.
  const carriedStates = new Set<string>()
  if (uses && parts) {
    const kept = new Set(
      collectSubset(system.system, parts.capped, !!system.id).states,
    )
    const prefix = `--${system.id ? `${system.id}-` : ''}toned_`
    const reads = new Set(
      [...`${generated.css}\n${parts.css}`.matchAll(/var\((--[\w-]+)/g)].map(
        ([, name]) => name!,
      ),
    )
    for (const state of uses.states)
      if (
        !kept.has(state) &&
        !reads.has(`${prefix}${state}`) &&
        !reads.has(`${prefix}${state}-not`)
      )
        carriedStates.add(state)
  }
  const subset =
    uses &&
    parts &&
    Object.freeze({
      ...uses,
      atoms: Object.freeze(uses.atoms.filter((atom) => !carried.has(atom))),
      pseudoElements: Object.freeze(
        uses.pseudoElements.filter((entry) => !drawn.has(entry)),
      ),
      states: Object.freeze(
        uses.states.filter((state) => !carriedStates.has(state)),
      ),
      parts: Object.freeze(parts.hashes),
      ...(parts.bare.length ? { bare: Object.freeze([...parts.bare]) } : {}),
      ...(parts.shared.some((list) => list.length)
        ? {
            shared: Object.freeze(
              parts.shared.map((list) => Object.freeze([...list])),
            ),
          }
        : {}),
      ...(carried.size ? { carried: Object.freeze([...carried].sort()) } : {}),
      ...(carriedStates.size
        ? { carriedStates: Object.freeze([...carriedStates].sort()) }
        : {}),
      ...(drawn.size
        ? { carriedPseudo: Object.freeze([...drawn].sort()) }
        : {}),
    })
  const artifact = !subset
    ? generated
    : carried.size || carriedStates.size || drawn.size
      ? generateArtifact(system.system, {
          scope: options.scope,
          layer: options.layer,
          systemId: system.id,
          subset,
        })
      : Object.freeze({
          css: generated.css,
          manifest: Object.freeze({ ...generated.manifest, subset }),
        })
  if (options.themes !== false) assertThemeSides(artifact.css, system)
  const extra = [
    ...[...extensions]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, css]) => css),
    ...(options.themes === false
      ? []
      : [
          generateThemes(system, {
            default: options.themes?.default,
            scope: options.scope,
          }),
        ]),
    // Compiled parts come last: they replace inline styles, which outranked
    // every class rule (build/parts.ts).
    parts?.css ?? '',
  ]
    .filter(Boolean)
    .join('\n')
  if (!extra) return artifact
  const css = `${artifact.css}\n${
    options.layer ? `@layer ${options.layer} {\n${extra}\n}` : extra
  }\n`
  return Object.freeze({
    css,
    manifest: Object.freeze({
      ...artifact.manifest,
      extensions: Object.freeze([...extensions.keys()].sort()),
      fingerprint: fingerprint(css),
    }),
  })
}

export type { TailwindCompiler, TailwindManifest } from './tailwind.ts'
export { buildTailwind, compileTailwindProfile } from './tailwind.ts'
