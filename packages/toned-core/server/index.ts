/** Pure resolution: no React imports, global config installation or host writes. */
import { resolveCssPlan } from '../backends/css/plan.ts'
import type { OutputBackend, ResolvedProps } from '../backends/index.ts'
import {
  cssVariablesBackend,
  inlineBackend,
  nativeBackend,
  pdfBackend,
} from '../backends/index.ts'
import type { ThemeSelectors } from '../backends/inline-themes.ts'
import { inlineThemes } from '../backends/inline-themes.ts'
import type { BuildManifest } from '../build/index.ts'
import {
  assertManifestConditions,
  systemDefinition,
} from '../build/manifest.ts'
import {
  partAtoms,
  partClass,
  partHash,
  partMarkers,
  withoutChannels,
  partPrefix,
  sharePrefix,
} from '../build/parts.ts'
import { assertPlanInSubset } from '../build/subset.ts'
import {
  type CompiledPlan,
  compilePlan,
  compileRules,
  explain as explainPlan,
  foldOperations,
  resolvePlan,
} from '../core/plan.ts'
import { pseudoMarker } from '../core/pseudo-elements.ts'
import { getStylesheetPlan } from '../stylesheet/plans.ts'
import {
  lowerNativeAnimation,
  type NativeAnimation,
  recordAnimation,
} from '../system/animations.ts'
import { ownerOf } from '../system/owner.ts'
import type { Palette } from '../system/palette.ts'
import type { SystemTheme } from '../system/theme-types.ts'
import { createTokenComposer } from '../system/token-composer.ts'
import type {
  AnimationInput,
  TokenStyleDeclaration,
  TokenSystem,
  Tokens,
} from '../types/index.ts'
import { cssVariableTokens } from '../utils/css-variable-tokens.ts'
import { immutableSnapshot, isImmutableSnapshot } from '../utils/immutable.ts'
import { BoundedMemo, plainKey } from '../utils/plain-key.ts'
import { resolvePlatformKeys } from '../utils/platform.ts'
import { SYMBOL_DEFAULTS } from '../utils/symbols.ts'

type SheetMeta<T> = T extends { readonly __toned__?: infer M } ? M : never
type SheetVariants<T> =
  SheetMeta<T> extends {
    mods: infer M
    defaults: infer D
  }
    ? [M] extends [never]
      ? never
      : Omit<M, keyof D> & Partial<Pick<M, Extract<keyof D, keyof M>>>
    : SheetMeta<T> extends { mods: infer M }
      ? M
      : never
type SheetOutput<T> =
  SheetMeta<T> extends { elements: infer E }
    ? Readonly<{ [K in keyof E]: ResolvedProps }>
    : Readonly<Record<string, ResolvedProps>>
type RuntimeInput = {
  variants?: object
  facts?: Readonly<Record<string, unknown>>
  tokens?: Tokens
}
type Input<T, Theme> = {
  variants: SheetVariants<T>
  facts?: Readonly<Record<string, string | number | boolean>>
  tokens?: Theme
}
type Arguments<T, Theme> = [SheetVariants<T>] extends [never]
  ? [input?: Omit<RuntimeInput, 'variants' | 'tokens'> & { tokens?: Theme }]
  : {} extends SheetVariants<T>
    ? [input?: Partial<Input<T, Theme>>]
    : [input: Input<T, Theme>]

/** Public, declaration-portable contract for pure server and document renderers. */
export interface PureRenderer<S extends TokenStyleDeclaration> {
  readonly backend: OutputBackend
  readonly system: TokenSystem<S>
  readonly tokens: SystemTheme<S>
  readonly manifest: BuildManifest | undefined
  validate(sheet: object): void
  /** A resolved part as this renderer's build wrote it: the class of a
   *  part style the subset build compiled (build/parts.ts), or unchanged. */
  compilePart(props: ResolvedProps): ResolvedProps
  readonly t: TokenSystem<S>['t']
  resolve<T extends object>(
    sheet: T,
    ...args: Arguments<T, SystemTheme<S>>
  ): SheetOutput<T>
  explain<T extends object>(
    sheet: T,
    ...args: Arguments<T, SystemTheme<S>>
  ): ReturnType<typeof explainPlan> & { output: SheetOutput<T> }
}

export { cssVariableTokens } from '../utils/css-variable-tokens.ts'

/** Explicit lightweight token composition, usable before a CSS manifest exists. */
export function createTokenStyles<S extends TokenStyleDeclaration>(
  system: TokenSystem<S>,
  options: {
    tokens: SystemTheme<NoInfer<S>>
    platform: 'web' | 'native'
    useClassName?: boolean
  },
): TokenSystem<S>['t'] {
  const context = Object.freeze({
    ...options,
    tokens: immutableSnapshot(options.tokens),
  })
  return createTokenComposer(
    () => system,
    () => context,
    undefined,
    true,
  )
}

export function createRenderer<S extends TokenStyleDeclaration>(
  system: TokenSystem<S>,
  options: {
    backend: OutputBackend
    manifest?: BuildManifest
    tokens: SystemTheme<NoInfer<S>>
    /** Native: render each animated part's reduced-motion frame instead of
     *  handing its keyframes to the motion player (see `animationOf`). */
    reducedMotion?: boolean
  },
): PureRenderer<S> {
  const { target } = options.backend
  if (target && system.targets && !system.targets.includes(target))
    throw new Error(
      `Toned renderer: system '${system.id ?? 'legacy'}' declares targets ${system.targets.map((t) => `'${t}'`).join(', ')}, not '${target}': add '${target}' to defineSystem({ targets }) to render it`,
    )
  const backendManifest = options.backend.manifest
  const sourceManifest = options.manifest ?? backendManifest
  // Renderer validation is identity-cached; its build contract must not change
  // when a caller mutates the manifest object or its condition/extension arrays.
  const manifest =
    sourceManifest &&
    immutableSnapshot({
      ...sourceManifest,
      conditions: [...sourceManifest.conditions],
      ...(sourceManifest.extensions
        ? { extensions: [...sourceManifest.extensions] }
        : {}),
      ...(sourceManifest.subset
        ? {
            subset: {
              atoms: [...sourceManifest.subset.atoms],
              pseudoElements: [...sourceManifest.subset.pseudoElements],
              states: [...sourceManifest.subset.states],
              alphas: [...sourceManifest.subset.alphas],
              media: [...sourceManifest.subset.media],
              ...(sourceManifest.subset.parts
                ? { parts: [...sourceManifest.subset.parts] }
                : {}),
              ...(sourceManifest.subset.bare
                ? { bare: [...sourceManifest.subset.bare] }
                : {}),
              ...(sourceManifest.subset.shared
                ? {
                    shared: sourceManifest.subset.shared.map((list) => [
                      ...list,
                    ]),
                  }
                : {}),
              ...(sourceManifest.subset.carried
                ? { carried: [...sourceManifest.subset.carried] }
                : {}),
              ...(sourceManifest.subset.carriedStates
                ? { carriedStates: [...sourceManifest.subset.carriedStates] }
                : {}),
              ...(sourceManifest.subset.carriedPseudo
                ? { carriedPseudo: [...sourceManifest.subset.carriedPseudo] }
                : {}),
              ...(sourceManifest.subset.pseudoAnimations
                ? {
                    pseudoAnimations: [
                      ...sourceManifest.subset.pseudoAnimations,
                    ],
                  }
                : {}),
              ...(sourceManifest.subset.animations
                ? { animations: [...sourceManifest.subset.animations] }
                : {}),
            },
          }
        : {}),
    })
  const backend = Object.freeze({
    ...options.backend,
    ...(backendManifest ? { manifest } : {}),
  })
  if (backend.requiresBuild && !backendManifest)
    throw new Error(
      'Toned renderer: backend requires a validated build artifact; use buildTailwind and createTailwindRuntime',
    )
  if (
    backend.requiresBuild &&
    options.manifest &&
    options.manifest.fingerprint !== backendManifest?.fingerprint
  )
    throw new Error(
      'Toned renderer: supplied manifest does not match the bound backend artifact',
    )
  if (
    manifest &&
    (manifest.systemId !== (system.id ?? 'legacy') ||
      manifest.namespace !== (system.id ?? null))
  )
    throw new Error(
      'Toned renderer: build manifest belongs to a different system namespace',
    )
  if (manifest && manifest.definition !== systemDefinition(system.system))
    throw new Error(
      'Toned renderer: build manifest has a different system definition; regenerate CSS',
    )
  const tokens = immutableSnapshot(options.tokens)
  // Native receives no CSS animation fields: they lower to the static frame
  // or to the animation the motion player plays (system/animations.ts).
  const animations =
    backend.platform === 'native'
      ? (system.config as { animations?: Record<string, AnimationInput> })
          ?.animations
      : undefined
  const lower = (
    props: ResolvedProps,
    played?: Record<string, NativeAnimation>,
    part = 'Root',
  ): ResolvedProps => {
    if (!animations) return props
    const lowered = lowerNativeAnimation(
      props.style,
      animations,
      options.reducedMotion,
    )
    if (lowered.animation && played) played[part] = lowered.animation
    return { ...props, style: lowered.style }
  }
  const assertSubset = (plan: CompiledPlan, compiledSheet = false) => {
    if (backend.id === 'css-vars' && manifest?.subset)
      assertPlanInSubset(
        manifest.systemId,
        manifest.subset,
        system.system,
        plan,
        !!system.id,
        compiledSheet,
      )
  }
  // A part style the subset build compiled renders as its class
  // (build/parts.ts); any other style stays inline.
  const compiledParts =
    backend.id === 'css-vars' && manifest?.subset?.parts?.length
      ? new Map(manifest.subset.parts.map((hash, index) => [hash, index]))
      : undefined
  const prefix = partPrefix(system)
  const shared = compiledParts && manifest?.subset?.shared
  const sharedPrefix = sharePrefix(system)
  /** A part's class, and the classes of the conditions it shares. */
  const bare = new Set(compiledParts ? manifest?.subset?.bare : undefined)
  const partClasses = (index: number) =>
    [
      ...(bare.has(index) ? [] : [partClass(prefix, index)]),
      ...(shared?.[index] ?? []).map((group) => partClass(sharedPrefix, group)),
    ].join(' ')
  // An atom only compiled parts carry has no rule of its own: a rendering
  // the build never compiled that needs one would lose its style.
  // So has a pseudo element field only compiled parts draw.
  const carried =
    backend.id === 'css-vars' &&
    (manifest?.subset?.carried?.length ||
      manifest?.subset?.carriedPseudo?.length)
      ? new Set([
          ...(manifest.subset.carried ?? []),
          ...(manifest.subset.carriedPseudo ?? []).map((entry) => {
            const [name = '', field = ''] = entry.split(':')
            return pseudoMarker(name, field)
          }),
        ])
      : undefined
  const namespace = system.id ? `${system.id}--` : ''
  const loose = (props: ResolvedProps): ResolvedProps => {
    if (carried)
      for (const name of (props.className ?? '').split(/\s+/)) {
        const key = name.startsWith(namespace)
          ? name.slice(namespace.length)
          : name
        if (carried.has(key))
          throw new Error(
            `Toned renderer: a part renders ${name}, which only compiled parts carry, with a style the subset build never compiled (other tokens, variants or facts); render it in a sheet buildStyles({ subset }) compiles, or regenerate CSS`,
          )
      }
    return props
  }
  const compiled = (props: ResolvedProps): ResolvedProps => {
    const hash = compiledParts && partHash(props.style)
    if (!hash) return loose(props)
    // A part that carries its atoms leaves only the markers on the element.
    const carrying = partHash(
      props.style,
      partAtoms(props.className ?? '', system.id).join(' '),
    )
    // A compiled part draws its pseudo elements in its own rules: it leaves
    // their channels off the element.
    const className = withoutChannels(props.className ?? '', system.id)
    if (carrying && compiledParts!.has(carrying))
      return {
        className: [
          ...partMarkers(className, system.id),
          partClasses(compiledParts!.get(carrying)!),
        ].join(' '),
        style: EMPTY_STYLE,
      }
    if (!compiledParts!.has(hash)) return loose(props)
    loose({ className, style: props.style })
    return {
      className:
        `${className} ${partClasses(compiledParts!.get(hash)!)}`.trim(),
      style: EMPTY_STYLE,
    }
  }
  const validated = new WeakSet<object>()
  const validate = (sheet: object) => {
    if (validated.has(sheet)) return
    const plan = getStylesheetPlan(sheet)
    if (plan.ref !== ownerOf(system))
      throw new Error(
        'Toned renderer: stylesheet belongs to a different system',
      )
    if (backend.browserConditions && !manifest)
      throw new Error(
        'Toned web renderer: a pre-generated CSS manifest is required',
      )
    if (backend.id === 'css-vars' && manifest)
      assertManifestConditions(
        manifest,
        resolvePlatformKeys(plan.rules, backend.platform),
      )
    const compiled = compilePlan(system, sheet, backend.platform)
    backend.validatePlan?.(compiled)
    assertSubset(compiled, true)
    validated.add(sheet)
  }
  const inputs = (sheet: object, input: RuntimeInput) => ({
    ...(sheet as Record<symbol, object>)[SYMBOL_DEFAULTS],
    ...Object.fromEntries(
      Object.entries(input.variants ?? {}).filter(
        ([, value]) => value !== undefined,
      ),
    ),
    ...input.facts,
  })
  // Resolved sheets are frozen and depend only on the sheet, the facts and the
  // token snapshot; memoise per sheet and snapshot, bounded per pair.
  const resolutions = new WeakMap<
    object,
    WeakMap<object, BoundedMemo<SheetOutput<object>>>
  >()
  const resolutionMemo = (sheet: object, tokens: object) => {
    let snapshots = resolutions.get(sheet)
    if (!snapshots) {
      snapshots = new WeakMap()
      resolutions.set(sheet, snapshots)
    }
    let memo = snapshots.get(tokens)
    if (!memo) {
      memo = new BoundedMemo(MAX_RESOLUTIONS_PER_SHEET)
      snapshots.set(tokens, memo)
    }
    return memo
  }
  const renderer = Object.freeze({
    backend,
    system,
    tokens,
    manifest,
    validate,
    compilePart: compiled,
    t: createTokenComposer(
      () => system,
      () => ({
        tokens,
        platform: backend.platform,
        useClassName: backend.id === 'css-vars',
      }),
      (value) => {
        const rules = resolvePlatformKeys({ Root: value }, backend.platform)
        if (backend.browserConditions && !manifest)
          throw new Error(
            'Toned web renderer: a pre-generated CSS manifest is required',
          )
        if (backend.id === 'css-vars' && manifest)
          assertManifestConditions(manifest, rules)
        const plan = compileRules(system, rules, backend.platform)
        backend.validatePlan?.(plan)
        assertSubset(plan)
        if (backend.id === 'css-vars')
          return resolveCssPlan(plan, system, tokens, {})['Root']!
        const selected =
          resolvePlan(
            plan,
            system,
            tokens,
            {},
            { preserveConditions: backend.browserConditions },
          )['Root'] ?? []
        return backend.resolvePlan
          ? backend.resolvePlan(selected, { system, part: 'Root' })
          : backend.resolve(lower(foldOperations(selected)))
      },
      true,
    ),
    explain<T extends object>(
      sheet: T,
      ...args: Arguments<T, SystemTheme<S>>
    ): ReturnType<typeof explainPlan> & { output: SheetOutput<T> } {
      validate(sheet)
      const input = (args[0] ?? {}) as RuntimeInput
      return {
        ...explainPlan(
          compilePlan(system, sheet, backend.platform),
          system,
          input.tokens ?? tokens,
          inputs(sheet, input),
        ),
        output: renderer.resolve(sheet, ...args),
      }
    },
    resolve<T extends object>(
      sheet: T,
      ...args: Arguments<T, SystemTheme<S>>
    ): SheetOutput<T> {
      validate(sheet)
      const input = (args[0] ?? {}) as RuntimeInput
      const facts = inputs(sheet, input)
      const activeTokens = input.tokens ?? tokens
      const key = isImmutableSnapshot(activeTokens)
        ? plainKey(facts)
        : undefined
      const memo =
        key === undefined ? undefined : resolutionMemo(sheet, activeTokens)
      const known = memo?.get(key!)
      if (known) return known as SheetOutput<T>
      const result: Record<string, ResolvedProps> = {}
      const played: Record<string, NativeAnimation> = {}
      if (backend.id !== 'css-vars') {
        const plan = compilePlan(system, sheet, backend.platform)
        const selected = resolvePlan(plan, system, activeTokens, facts, {
          preserveConditions: backend.browserConditions,
        })
        for (const part of plan.parts)
          result[part] = backend.resolvePlan
            ? backend.resolvePlan(selected[part]!, { system, part })
            : backend.resolve(
                lower(foldOperations(selected[part]!), played, part),
              )
      } else {
        const resolved = resolveCssPlan(
          compilePlan(system, sheet, 'web'),
          system,
          activeTokens,
          facts,
        )
        for (const [part, props] of Object.entries(resolved))
          result[part] = compiled(props)
      }
      const output = immutableSnapshot(result) as SheetOutput<T>
      for (const [part, animation] of Object.entries(played))
        recordAnimation((output as Record<string, object>)[part]!, animation)
      // Opaque outputs are not snapshots and stay unshared.
      if (memo && isImmutableSnapshot(output)) memo.set(key!, output)
      return output
    },
  })
  return renderer
}
const MAX_RESOLUTIONS_PER_SHEET = 64
const EMPTY_STYLE = Object.freeze({})

export function createWebRenderer<S extends TokenStyleDeclaration>(
  system: TokenSystem<S>,
  options: { manifest: BuildManifest; tokens?: SystemTheme<NoInfer<S>> },
) {
  return createRenderer(system, {
    ...options,
    tokens: options.tokens ?? (cssVariableTokens() as SystemTheme<NoInfer<S>>),
    backend: cssVariablesBackend,
  })
}
export function createNativeRenderer<S extends TokenStyleDeclaration>(
  system: TokenSystem<S>,
  options: {
    tokens: SystemTheme<NoInfer<S>>
    /** Render each animated part's reduced-motion frame (system/animations.ts). */
    reducedMotion?: boolean
  },
) {
  return createRenderer(system, { ...options, backend: nativeBackend })
}

/**
 * Static HTML/email output with explicit literal theme tokens and no global installation.
 *
 * With a `palette`, the default theme renders inline and `themeCss` carries the
 * `<style>` text that switches to the palette's other themes: `prefers-color-scheme`
 * for a theme with a `colorScheme`, plus any `themeSelectors` ancestors. Parts
 * get the `tnd-` classes those rules target. See backends/inline-themes.ts.
 */
export function createInlineRenderer<S extends TokenStyleDeclaration>(
  system: TokenSystem<S>,
  options: {
    tokens: SystemTheme<NoInfer<S>>
    palette?: Palette
    themeSelectors?: ThemeSelectors
  },
): PureRenderer<S> & { readonly themeCss: string } {
  if (!options.palette)
    return Object.freeze({
      ...createRenderer(system, {
        tokens: options.tokens,
        backend: inlineBackend,
      }),
      themeCss: '',
    })
  const themes = inlineThemes(
    system,
    options.palette,
    options.tokens as Tokens,
    options.themeSelectors,
  )
  return Object.freeze({
    ...createRenderer(system, {
      tokens: themes.tokens as SystemTheme<NoInfer<S>>,
      backend: themes.backend,
    }),
    themeCss: themes.css,
  })
}

/** Static PDF point values in the supported React PDF/Forme profile. */
export function createPdfRenderer<S extends TokenStyleDeclaration>(
  system: TokenSystem<S>,
  options: { tokens: SystemTheme<NoInfer<S>> },
) {
  return createRenderer(system, { ...options, backend: pdfBackend })
}
