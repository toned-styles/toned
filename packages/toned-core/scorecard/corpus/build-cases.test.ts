import type * as NodeFsPromises from 'node:fs/promises'
import { relative } from 'node:path'

import { expect, test, vi } from 'vitest'

import { coreRoot } from '../probe.ts'
import type { CorpusCase } from './case.ts'

/** Every directory or file the output cache creates, recorded through the real calls. */
const written = vi.hoisted(() => [] as string[])
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof NodeFsPromises>()
  const record =
    <A extends unknown[], R>(call: (path: never, ...rest: A) => R) =>
    (path: unknown, ...rest: A): R => {
      written.push(String(path))
      return call(path as never, ...rest)
    }
  return {
    ...fs,
    default: fs,
    mkdir: record(fs.mkdir),
    writeFile: record(fs.writeFile),
  }
})

const insidePackage = (path: string) =>
  !relative(coreRoot, path).startsWith('..')

// A package's tests may run where its source tree is read-only, or under a
// harness that refuses writes there: a case's build keeps its cache outside.
test('a corpus case that runs a Vite build writes its output cache outside the package', async () => {
  // Cases are deliberate mistakes outside the typed project, so load one as the runner does.
  const { default: unknownOutputVite } = (await import(
    new URL('./cases/unknown-output-vite.ts', import.meta.url).href
  )) as { default: CorpusCase }
  written.length = 0
  await expect(unknownOutputVite.build?.()).rejects.toThrow(/\bsample\b/)
  expect(written.length).toBeGreaterThan(0)
  expect(written.filter(insidePackage)).toEqual([])
})
