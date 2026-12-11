// Ported from UI SDK (https://github.com/vercel-labs/ui),
// packages/core/src/foundation/text/locale.ts at 98ba9fd0
// (@ui-sdk/*@0.1.0-beta.5). Copyright 2026 Vercel, Inc. Licensed under the
// Apache License, Version 2.0; see ./LICENSE-ui-sdk in this directory.
//
// Modified by Haelo Health: kept toLocale and userLocale, the two match.ts needs;
// dropped pageLocale, bindPageLocale and localeOf.
//
// The user's language, in a form Intl accepts. Systems hand out tags every
// Intl constructor rejects with a RangeError: `lang="en_US"` is common, and
// headless Chromium on Linux reports `navigator.language` as `en-US@posix`.

/** A language tag Intl accepts, read from a BCP 47 or POSIX one (`en_US`), or undefined. */
export function toLocale(tag: string | null | undefined): string | undefined {
  // A POSIX locale's encoding and modifier go, as in `de_DE.UTF-8@euro`.
  try {
    return Intl.getCanonicalLocales(
      tag ? tag.replace(/[.@].*$/, '').replaceAll('_', '-') : [],
    )[0]
  } catch {
    return undefined
  }
}

/** The user's language, which their typing is in. Undefined on the server. */
export function userLocale(): string | undefined {
  if (typeof navigator === 'undefined') return undefined
  return toLocale(navigator.languages?.[0] ?? navigator.language)
}
