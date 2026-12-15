import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { build } from 'vite'

import { tonedOutputs } from '../../../vite/index.ts'
import { scratchDirectory } from '../../probe.ts'
import { defineCase } from '../case.ts'

const root = fileURLToPath(new URL('../../fixture', import.meta.url))

export default defineCase({
  id: 'unknown-output-vite',
  description:
    'A Vite app importing an output that no `*.toned.ts` declares (`toned:nope/manifest`)',
  category: 'outputs',
  baseline: { stage: 'build', namesFix: true },
  fix: /\bsample\b/,
  // The output cache goes to a scratch directory, not the fixture's node_modules.
  build: async () => {
    const cacheDir = scratchDirectory('toned-corpus-vite-')
    try {
      return await build({
        root,
        cacheDir,
        configFile: false,
        logLevel: 'silent',
        plugins: [tonedOutputs({ outputs: ['outputs/*.toned.ts'] })],
        build: {
          write: false,
          rollupOptions: { input: `${root}/mistakes/vite/entry.js` },
        },
      })
    } finally {
      rmSync(cacheDir, { recursive: true, force: true })
    }
  },
})
