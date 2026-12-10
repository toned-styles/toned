// Ported from UI SDK (https://github.com/vercel-labs/ui),
// packages/core/src/foundation/text/match.ts at 98ba9fd0
// (@ui-sdk/*@0.1.0-beta.5). Copyright 2026 Vercel, Inc. Licensed under the
// Apache License, Version 2.0; see ./LICENSE-ui-sdk in this directory.
//
// Modified by Haelo Health: kept the folding half (createFolder, foldText) that
// typeahead needs; dropped setMatchLocale and the match-range and
// highlight-segment functions.
//
// How text matches what the user typed, in their language: case and accents
// don't count where their language says they don't, through `Intl.Collator`
// at base sensitivity. Folding keeps every character in place, one UTF-16
// unit for one, so a match in the folded text is the same range in the label.
import { userLocale } from './locale.ts'

// Letters NFD can't take apart, like ø or ł, are tried against these.
const latinLetters = 'abcdefghijklmnopqrstuvwxyz'
const diacritics = /\p{Diacritic}/gu
const latin = /\p{Script=Latin}/u
// oxlint-disable-next-line no-control-regex -- the ASCII range, ported as written
const ascii = /^[\u0000-\u007f]*$/

// Locales whose lowercase differs from the default, like Turkish dotless i.
const specialCase = /^(tr|az|lt)\b/i

/** The folded-text cache is bounded, so labels that come and go can't grow it forever. */
const MAX_FOLDED_TEXTS = 50_000

/**
 * Folds text for matching in one locale: `fold("Łódź")` is `"lodz"` in
 * English, while Swedish keeps `"ä"` apart from `"a"`. The result has the
 * text's length, so indexes into it are indexes into the text.
 */
function createFolder(locale?: string) {
  const collator = new Intl.Collator(locale, {
    sensitivity: 'base',
    usage: 'search',
  })
  const lower = specialCase.test(locale ?? '')
    ? (text: string) => text.toLocaleLowerCase(locale)
    : (text: string) => text.toLowerCase()
  const chars = new Map<string, string>()
  const texts = new Map<string, string>()

  // One character's folded form, the same length, decided once by the collator.
  function foldChar(char: string) {
    let folded = chars.get(char)
    if (folded !== undefined) return folded
    const lowered = lower(char)
    if (char < '\u0080') {
      chars.set(char, lowered)
      return lowered
    }
    const stripped = lower(char.normalize('NFD').replace(diacritics, ''))
    if (
      stripped.length === char.length &&
      stripped !== lowered &&
      collator.compare(char, stripped) === 0
    ) {
      folded = stripped
    } else if (latin.test(char)) {
      folded = [...latinLetters].find(
        (letter) => collator.compare(char, letter) === 0,
      )
    }
    folded ??= lowered.length === char.length ? lowered : char
    chars.set(char, folded)
    return folded
  }

  function fold(text: string) {
    let folded = texts.get(text)
    if (folded !== undefined) return folded
    if (ascii.test(text)) {
      folded = lower(text)
    } else {
      folded = ''
      for (const char of text) folded += foldChar(char)
    }
    if (texts.size > MAX_FOLDED_TEXTS) texts.clear()
    texts.set(text, folded)
    return folded
  }

  return { locale, fold }
}

type Folder = ReturnType<typeof createFolder>

let folder: Folder | undefined
let watching = false

function userFolder(): Folder {
  if (folder) return folder
  // The user can switch languages while the page is open.
  if (
    !watching &&
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
  ) {
    watching = true
    window.addEventListener('languagechange', () => (folder = undefined))
  }
  return (folder = createFolder(userLocale()))
}

/** Text folded for matching in the user's language: case and accents that don't count there are gone. */
export const foldText = (text: string): string => userFolder().fold(text)
