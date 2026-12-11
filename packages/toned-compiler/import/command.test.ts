import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test } from 'vitest'

import { importSummary, parseImportArgs, runImport } from './command.ts'
import type { Report } from './index.ts'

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
    pages: ['p.html'],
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
  expect(
    parseImportArgs(['a.html', 'b/index.html', '--out', 'o']).pages,
  ).toEqual(['a.html', 'b/index.html'])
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
    pages: [join(dir, 'page.html')],
    system: 'none',
    out,
    replace: false,
    root: dir,
  }
  const result = await runImport(args)
  expect(importSummary(result).counts).toMatchObject({
    declarations: 1,
    token: 1,
  })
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
  expect((withSystem.report as Report).system).toBe(join(dir, 'system.ts'))
  expect(Object.keys(withSystem.files)).not.toContain('brand.ts')
})

test('several pages: one brand at the top, each page in its folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'toned-import-site-'))
  mkdirSync(join(dir, 'order'))
  writeFileSync(join(dir, 'site.css'), '.a { color: #111111 }')
  const html = (extra: string) =>
    `<!doctype html><html><head><link rel="stylesheet" href="/site.css"><link rel="stylesheet" href="local.css"></head><body><div class="a">x</div>${extra}</body></html>`
  writeFileSync(join(dir, 'index.html'), html(''))
  writeFileSync(join(dir, 'local.css'), '.a { padding: 4px }')
  writeFileSync(join(dir, 'order', 'index.html'), html('<p class="b">y</p>'))
  writeFileSync(join(dir, 'order', 'local.css'), '.b { color: #222222 }')
  const out = join(dir, 'out')
  const result = await runImport({
    pages: [join(dir, 'index.html'), join(dir, 'order', 'index.html')],
    system: 'none',
    out,
    replace: false,
    root: dir,
  })
  expect(importSummary(result).counts).toMatchObject({
    declarations: 4,
    token: 4,
  })
  expect(readdirSync(out).sort()).toEqual([
    'brand.ts',
    'home',
    'order',
    'report.json',
    'report.md',
    'vocabulary.ts',
  ])
  expect(readdirSync(join(out, 'order'))).toContain('b.sketch.tsx')
  expect(readFileSync(join(out, 'home', 'a.styles.ts'), 'utf8')).toContain(
    "'../brand.ts'",
  )
})
