import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const electronBinary = require('electron')
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const vitestEntry = resolve(appRoot, 'node_modules/vitest/vitest.mjs')

const result = spawnSync(electronBinary, [vitestEntry, ...process.argv.slice(2)], {
  cwd: appRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1'
  }
})

if (result.error) {
  console.error(result.error)
  process.exit(1)
}

process.exit(result.status ?? 1)
