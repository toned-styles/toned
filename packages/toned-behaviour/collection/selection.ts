// Ported from UI SDK (https://github.com/vercel-labs/ui),
// packages/core/src/foundation/selection/selection-model.ts at 98ba9fd0
// (@ui-sdk/*@0.1.0-beta.5). Copyright 2026 Vercel, Inc. Licensed under the
// Apache License, Version 2.0; see ./LICENSE-ui-sdk in this directory.
//
// Modified by Haelo Health: kept only `toggledKeys`, which ToggleGroup uses. The
// range and key-selection model (listbox-range.ts, createKeySelection) are
// left upstream until something here needs them.

/** The selection with `key` added, or removed when it's there, like Ctrl+Space. */
export function toggledKeys(
  selected: readonly string[],
  key: string,
): string[] {
  return selected.includes(key)
    ? selected.filter((item) => item !== key)
    : [...selected, key]
}
