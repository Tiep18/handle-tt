import { expect, it } from 'vitest'
import { shouldHideWorkspace, shouldQuitWhenAllWindowsClosed } from '../../../src/main/runtimeMode'

it('hides the workspace only when a tray is active and quit has not started', () => {
  expect(shouldHideWorkspace(true, false)).toBe(true)
  expect(shouldHideWorkspace(true, true)).toBe(false)
  expect(shouldHideWorkspace(false, false)).toBe(false)
})

it('keeps the Electron process alive after the OAuth window closes during a Meta spike', () => {
  expect(shouldQuitWhenAllWindowsClosed('win32', true)).toBe(false)
  expect(shouldQuitWhenAllWindowsClosed('win32', false)).toBe(true)
  expect(shouldQuitWhenAllWindowsClosed('darwin', false)).toBe(false)
})
