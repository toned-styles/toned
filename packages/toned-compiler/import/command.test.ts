import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test } from 'vitest'

import { parseImportArgs, runImport } from './command.ts'

test('arguments: page, system, out and the optional flags', () => {
  expect(
    parseImportArgs([
      'p.html',
      '--system',
      'none',
      '--out=o',
      '--replace',
      '--root',
      'r',
      '--exact',
      '--class-prefix',
      'hq-',
      '--route',
      '/b9/=/next',
      '--route=/b9/order/=/next/order',
    ]),
  ).toEqual({
    page: 'p.html',
    system: 'none',
    out: 'o',
    replace: true,
    root: 'r',
    exact: true,
    classPrefix: 'hq-',
    routes: { '/b9/': '/next', '/b9/order/': '/next/order' },
  })
  expect(() =>
    parseImportArgs(['p.html', '--out', 'o', '--route', 'x']),
  ).toThrow(/--route needs <path>=<route>/)
  expect(() => parseImportArgs(['p.html'])).toThrow(/expected toned import/)
  expect(() => parseImportArgs(['p.html', '--out', 'o', '--x'])).toThrow(
    /unknown flag --x/,
  )
})

test('writes the files, reads root-absolute stylesheets and refuses an existing out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'toned-import-'))
  writeFileSync(join(dir, 'site.css'), '.a { color: #111111 }')
  writeFileSync(
    join(dir, 'page.html'),
    '<!doctype html><html><head><link rel="stylesheet" href="/site.css"></head><body><div class="a">x</div></body></html>',
  )
  const out = join(dir, 'out')
  const args = {
    page: join(dir, 'page.html'),
    system: 'none',
    out,
    replace: false,
    root: dir,
  }
  const { report } = await runImport(args)
  expect(report.counts).toMatchObject({ declarations: 1, token: 1 })
  expect(readdirSync(out)).toContain('a.sketch.tsx')
  await expect(runImport(args)).rejects.toThrow(/exists; pass --replace/)
  await runImport({ ...args, replace: true })

  writeFileSync(
    join(dir, 'system.ts'),
    `export const vocabulary = ${readFileSync(join(out, 'vocabulary.ts'), 'utf8').split('export const vocabulary = ')[1]}`,
  )
  const withSystem = await runImport({
    ...args,
    replace: true,
    system: join(dir, 'system.ts'),
  })
  expect(withSystem.report.system).toBe(join(dir, 'system.ts'))
  expect(Object.keys(withSystem.files)).not.toContain('brand.ts')
})
