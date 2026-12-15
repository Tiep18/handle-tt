import { constants, copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const dbFilename = 'import-queue.sqlite'
const dbSidecars = ['import-queue.sqlite-wal', 'import-queue.sqlite-shm']

function isSamePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/**
 * Copies `.env` and SQLite queue files once from the legacy `app` userData folder
 * into the branded `Handle TT` userData folder without overwriting existing files.
 */
export function migrateLegacyUserData(targetDir: string, legacyDir: string): { copied: string[] } {
  const resolvedTarget = resolve(targetDir)
  const resolvedLegacy = resolve(legacyDir)
  if (isSamePath(resolvedTarget, resolvedLegacy) || !existsSync(resolvedLegacy)) {
    return { copied: [] }
  }

  const candidates: string[] = []
  if (existsSync(join(resolvedLegacy, '.env')) && !existsSync(join(resolvedTarget, '.env'))) {
    candidates.push('.env')
  }

  const shouldCopyDb =
    existsSync(join(resolvedLegacy, dbFilename)) && !existsSync(join(resolvedTarget, dbFilename))
  if (shouldCopyDb) {
    candidates.push(dbFilename)
    for (const sidecar of dbSidecars) {
      if (existsSync(join(resolvedLegacy, sidecar)) && !existsSync(join(resolvedTarget, sidecar))) {
        candidates.push(sidecar)
      }
    }
  }

  if (candidates.length === 0) {
    return { copied: [] }
  }

  mkdirSync(resolvedTarget, { recursive: true })
  const copied: string[] = []
  for (const filename of candidates) {
    copyFileSync(
      join(resolvedLegacy, filename),
      join(resolvedTarget, filename),
      constants.COPYFILE_EXCL
    )
    copied.push(filename)
  }

  return { copied }
}
