import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrateLegacyUserData } from '../../../src/main/legacyUserData'

describe('migrateLegacyUserData', () => {
  it('copies .env, sqlite database, and WAL sidecars into an empty target directory without deleting originals', () => {
    const root = mkdtempSync(join(tmpdir(), 'handle-tt-migrate-'))
    try {
      const legacyDir = join(root, 'app')
      const targetDir = join(root, 'Handle TT')
      mkdirSync(legacyDir, { recursive: true })
      writeFileSync(join(legacyDir, '.env'), 'META_APP_ID=123\n')
      writeFileSync(join(legacyDir, 'import-queue.sqlite'), 'db-bytes')
      writeFileSync(join(legacyDir, 'import-queue.sqlite-wal'), 'wal-bytes')

      const result = migrateLegacyUserData(targetDir, legacyDir)

      expect(result.copied).toEqual(['.env', 'import-queue.sqlite', 'import-queue.sqlite-wal'])
      expect(readFileSync(join(targetDir, '.env'), 'utf8')).toBe('META_APP_ID=123\n')
      expect(readFileSync(join(targetDir, 'import-queue.sqlite'), 'utf8')).toBe('db-bytes')
      expect(readFileSync(join(targetDir, 'import-queue.sqlite-wal'), 'utf8')).toBe('wal-bytes')
      expect(existsSync(join(legacyDir, '.env'))).toBe(true)
      expect(existsSync(join(legacyDir, 'import-queue.sqlite'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('never overwrites existing .env or database files and skips legacy WAL/SHM when target DB already exists', () => {
    const root = mkdtempSync(join(tmpdir(), 'handle-tt-migrate-'))
    try {
      const legacyDir = join(root, 'app')
      const targetDir = join(root, 'Handle TT')
      mkdirSync(legacyDir, { recursive: true })
      mkdirSync(targetDir, { recursive: true })
      writeFileSync(join(legacyDir, '.env'), 'OLD_ENV')
      writeFileSync(join(legacyDir, 'import-queue.sqlite'), 'old-db')
      writeFileSync(join(legacyDir, 'import-queue.sqlite-wal'), 'old-wal')
      writeFileSync(join(legacyDir, 'import-queue.sqlite-shm'), 'old-shm')
      writeFileSync(join(targetDir, '.env'), 'NEW_ENV')
      writeFileSync(join(targetDir, 'import-queue.sqlite'), 'new-db')

      const result = migrateLegacyUserData(targetDir, legacyDir)

      expect(result.copied).toEqual([])
      expect(readFileSync(join(targetDir, '.env'), 'utf8')).toBe('NEW_ENV')
      expect(readFileSync(join(targetDir, 'import-queue.sqlite'), 'utf8')).toBe('new-db')
      expect(existsSync(join(targetDir, 'import-queue.sqlite-wal'))).toBe(false)
      expect(existsSync(join(targetDir, 'import-queue.sqlite-shm'))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('returns empty copied when legacy directory is missing or matches target directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'handle-tt-migrate-'))
    try {
      const missingLegacy = join(root, 'missing')
      const targetDir = join(root, 'Handle TT')

      expect(migrateLegacyUserData(targetDir, missingLegacy)).toEqual({ copied: [] })
      expect(existsSync(targetDir)).toBe(false)

      mkdirSync(targetDir, { recursive: true })
      writeFileSync(join(targetDir, '.env'), 'META_APP_ID=1\n')
      expect(migrateLegacyUserData(targetDir, targetDir)).toEqual({ copied: [] })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
