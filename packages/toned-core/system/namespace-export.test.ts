import { expect, test } from 'vitest'

import { namespaceCss } from './index.ts'

test('namespaceCss is exported from the system subpath, as the README says', () => {
  expect(namespaceCss(':root{--brand:#246}', 'app')).toBe(
    ':root{--app-brand:#246}',
  )
})

test('a quoted url holding a parenthesis stays one string', () => {
  // A data URL svg carries `url(%23p)` inside its quotes. Ending the url at
  // that first `)` left a quote open and hid every later parameter.
  expect(
    namespaceCss(
      `.a{background:url("data:image/svg+xml,%3Crect filter='url(%23p)'/%3E");}.b{color:var(--ink)}.c{content:'x'}`,
      'app',
    ),
  ).toBe(
    `.app--a{background:url("data:image/svg+xml,%3Crect filter='url(%23p)'/%3E");}.app--b{color:var(--app-ink)}.app--c{content:'x'}`,
  )
})
