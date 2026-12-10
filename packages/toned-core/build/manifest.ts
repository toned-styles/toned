import type { TokenStyleDeclaration } from '../types/index.ts'
import {
  canonicalAtomKey,
  collectAdHocConditions,
} from '../utils/conditions.ts'
import { collectWebRules } from '../web/collect.ts'
import type { BuildSubset } from './subset.ts'

export type BuildManifest = Readonly<{
  version: 1
  systemId: string
  /** null is anonymous legacy output; the explicit id 'legacy' is distinct. */
  namespace: string | null
  /** Exact static schema, including named thresholds and token vocabulary. */
  definition: string
  /** The declared width atoms (`conditions.widths`), sorted. Named
   *  conditions belong to definition. */
  conditions: readonly string[]
  fingerprint: string
  extensions?: readonly string[]
  /** Present for a subset build: the only token values and pseudo element
   *  fields its CSS writes. The renderer refuses a sheet that needs others. */
  subset?: BuildSubset
}>

export type BuildArtifact = Readonly<{ css: string; manifest: BuildManifest }>

/** Stable content identifier, not a security hash or an equality shortcut. */
export function fingerprint(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(36)
}

export function assertManifestConditions(
  manifest: BuildManifest,
  rules: unknown,
): void {
  for (const name of collectWebRules(rules, manifest.systemId).keys()) {
    if (!manifest.extensions?.includes(name))
      throw new Error(
        `Toned manifest ${manifest.systemId}: webRules absent from build inventory; add the stylesheet to buildStyles({ sheets }) (the one input sheets still feed; $webRules is deprecated)`,
      )
  }
  const needed = new Set<string>()
  collectManifestConditions(rules, needed)
  const emitted = new Set(manifest.conditions.map(canonicalAtomKey))
  for (const atom of needed) {
    if (!emitted.has(canonicalAtomKey(atom)))
      throw new Error(
        `Toned manifest ${manifest.systemId}: undeclared condition ${atom}; declare its width in the system's conditions.widths and regenerate CSS`,
      )
  }
}

/** Check an emitted asset against its manifest before publishing the pair.
 * This detects accidental drift; the fingerprint is not a security digest. */
export function assertBuildArtifact({ css, manifest }: BuildArtifact): void {
  if (fingerprint(css) !== manifest.fingerprint)
    throw new Error(
      'Toned build: CSS asset does not match its manifest fingerprint',
    )
}

/** Structural identity is compared exactly, never through the CSS content hash.
 * Function implementations still require the normal build/asset version pipeline.
 *
 * Tokens are compared in name order, not insertion order. A system is usually
 * assembled by spreading module namespace objects, and runtimes disagree on a
 * namespace's key order: the spec (and Bun, Node) sort it by name, while Vite's
 * SSR module runner returns declaration order. The committed CSS already fixes
 * the cascade, so the order a runtime happens to build is not part of identity. */
export function systemDefinition(system: TokenStyleDeclaration): string {
  // Module namespaces can enumerate exports differently after bundling. The
  // schema is keyed by token name; asset bytes retain their own fingerprint.
  const entries = Object.entries(system).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )
  const tokenShapes = entries.flatMap(([name, token]) => {
    if (
      !token ||
      typeof token !== 'object' ||
      !('resolve' in token) ||
      !('values' in token)
    )
      return []
    return [
      [
        name,
        {
          values: token.values,
          properties: 'properties' in token ? token.properties : undefined,
          dynamic: 'dynamic' in token ? token.dynamic : undefined,
          $types: '$types' in token ? token.$types : undefined,
          inherit: 'inherit' in token ? token.inherit : undefined,
          alphaChannel:
            'alphaChannel' in token ? token.alphaChannel : undefined,
          alphaSteps: 'alphaSteps' in token ? token.alphaSteps : undefined,
          pseudoRules:
            'pseudoRules' in token && typeof token.pseudoRules === 'function',
        },
      ],
    ]
  })
  return JSON.stringify({
    layout: system.layoutContext,
    breakpoints: system.breakpoints,
    containers: system.containers,
    states: system.states,
    base: system.base,
    animations: system.animations,
    bridges: system.bridges,
    responsiveTokens: system.responsiveTokens,
    widths: system.widths,
    externalCssVariables: system.externalCssVariables,
    tokens: tokenShapes,
  })
}

/** Walk the complete immutable plan, including symbol-carried layers/ASTs.
 * No depth limit: nested conditions are a supported authoring feature. */
export function collectManifestConditions(
  input: unknown,
  out: Set<string>,
): void {
  collectAdHocConditions(input, out)
}
