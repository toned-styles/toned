import type * as NodeFs from 'node:fs'
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test, vi } from 'vitest'

import { features } from './conformance/matrix-fixtures/features.ts'
import { targets } from './conformance/matrix-fixtures/targets.ts'
import { buildMatrix } from './conformance/matrix.ts'
import { compileDiagnostics, coreRoot } from './probe.ts'

/** Every path the probes write or create, recorded through the real calls. */
const written = vi.hoisted(() => [] as string[])
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof NodeFs>()
  const record =
    <A extends unknown[], R>(call: (path: never, ...rest: A) => R) =>
    (path: unknown, ...rest: A): R => {
      written.push(String(path))
      return call(path as never, ...rest)
    }
  return {
    ...fs,
    default: fs,
    writeFileSync: record(fs.writeFileSync),
    mkdirSync: record(fs.mkdirSync),
    mkdtempSync: record(fs.mkdtempSync),
  }
})

const fixture = (file: string) =>
  fileURLToPath(
    new URL(`./conformance/matrix-fixtures/${file}`, import.meta.url),
  )
const insidePackage = (path: string) =>
  !relative(coreRoot, path).startsWith('..')

// A package's tests may run where its source tree is read-only, or under a
// harness that refuses writes there; a probe killed midway must leave no residue.
describe('the scorecard probes write only outside the package', () => {
  test('compiling case files', () => {
    written.length = 0
    const file = fixture('features.ts')
    expect(compileDiagnostics([file]).get(file)).toEqual([])
    expect(written.length).toBeGreaterThan(0)
    expect(written.filter(insidePackage)).toEqual([])
  })
  test('type-probing a conformance matrix', async () => {
    written.length = 0
    const cells = await buildMatrix({
      features,
      targets,
      featuresModule: fixture('features.ts'),
      targetsModule: fixture('targets.ts'),
    })
    expect(
      cells.find((c) => c.feature === 'bad' && c.target === 'strict'),
    ).toMatchObject({ outcome: 'type-error' })
    expect(written.filter(insidePackage)).toEqual([])
  })
})
