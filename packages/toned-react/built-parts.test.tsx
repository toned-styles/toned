// @vitest-environment happy-dom
import { defineSystem, defineToken } from '@toned/core'
import { buildStyles } from '@toned/core/build'
import { createWebRenderer } from '@toned/core/server'
import { renderToString } from 'react-dom/server'
import { expect, test } from 'vitest'

import { BuiltParts, TonedProvider } from './index.ts'
import web from './react-web.ts'

const ui = defineSystem({
  id: 'bp',
  tokens: {
    opacity: defineToken({
      values: [0.5, 1],
      resolve: (opacity: number) => ({ opacity }),
    }),
  },
})
const sheet = ui.stylesheet({
  Fill: { opacity: 1, ':hover': { opacity: 0.5 } },
  Ext: { opacity: 0.5 },
})

const render = (
  manifest: Parameters<typeof createWebRenderer>[1]['manifest'],
) =>
  renderToString(
    <TonedProvider renderer={createWebRenderer(ui, { manifest })} host={web}>
      <BuiltParts sheet={sheet} parts={{ fill: 'Fill', 'ext-a': 'Ext' }} />
    </TonedProvider>,
  )

test('the server publishes the classes of the parts a script builds, as JSON the script reads', () => {
  const { manifest } = buildStyles(ui, { subset: { sheets: [sheet] } })
  const html = render(manifest)
  const json =
    /<script type="application\/json" data-toned-built="">(.*?)<\/script>/.exec(
      html,
    )?.[1]
  expect(json).toBeDefined()
  const map = JSON.parse(json!) as Record<string, string>
  expect(Object.keys(map)).toEqual(['fill', 'ext-a'])
  expect(map['fill']).toMatch(/bp--_p[0-9a-z]+/)
  expect(map['fill']).not.toBe(map['ext-a'])
})

test('a part that would render an inline style cannot be built by a script: the renderer needs the subset manifest', () => {
  expect(() => render(buildStyles(ui).manifest)).toThrow(/Fill.*inline style/)
})
