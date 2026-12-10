// @vitest-environment happy-dom
import { defineSystem, defineToken } from '@toned/core'
import { buildStyles } from '@toned/core/build'
import { createWebRenderer } from '@toned/core/server'
import { renderToString } from 'react-dom/server'
import { expect, test } from 'vitest'

import { TonedProvider, useStyles } from './index.ts'
import web from './react-web.ts'

const ui = defineSystem({
  id: 'cp',
  tokens: {
    opacity: defineToken({
      values: [0.5, 1],
      resolve: (opacity: number) => ({ opacity }),
    }),
  },
})
const sheet = ui.stylesheet({
  Root: { opacity: 1, ':hover': { opacity: 0.5 } },
})

function Card() {
  const s = useStyles(sheet)
  return <div {...s.Root}>card</div>
}

const markup = (
  manifest: Parameters<typeof createWebRenderer>[1]['manifest'],
) =>
  renderToString(
    <TonedProvider renderer={createWebRenderer(ui, { manifest })} host={web}>
      <Card />
    </TonedProvider>,
  )

test('a part the subset build compiled renders as its class, with no inline style', () => {
  const subset = buildStyles(ui, { subset: { sheets: [sheet] } })
  const inline = markup(buildStyles(ui).manifest)
  expect(inline).toContain('style=')
  const html = markup(subset.manifest)
  expect(html).not.toContain('style=')
  const [name] = html.match(/cp--_p[0-9a-z]+/) ?? []
  expect(name).toBeDefined()
  expect(subset.css).toContain(`.${name}.${name}{`)
})
