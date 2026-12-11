/**
 * The packages ship as TypeScript source. A consumer whose tooling hands a
 * package file straight to Node (a Vite config that imports a toned build
 * plugin, a script run with `node file.ts`) loads it with Node's type
 * stripping, which refuses syntax that emits code: parameter properties,
 * enums and namespaces. Every source file must load that way.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../../..')
const packages = join(root, 'packages')

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory())
      return entry.name === 'node_modules' || entry.name === 'dist'
        ? []
        : sources(path)
    return /\.(m|c)?ts$/.test(entry.name) && !entry.name.endsWith('.d.ts')
      ? [path]
      : []
  })

describe('package sources', () => {
  it("load under Node's type stripping", () => {
    const refused = sources(packages).flatMap((path) => {
      try {
        stripTypeScriptTypes(readFileSync(path, 'utf8'), { mode: 'strip' })
        return []
      } catch (error) {
        return [
          `${relative(root, path)}: ${(error as Error).message.split('\n')[0]}`,
        ]
      }
    })
    expect(refused).toEqual([])
  })
})
