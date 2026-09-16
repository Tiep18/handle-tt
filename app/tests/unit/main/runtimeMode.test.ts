import { expect, it } from 'vitest'
import { shouldQuitWhenAllWindowsClosed } from '../../../src/main/runtimeMode'

it('keeps the Electron process alive after the OAuth window closes during a Meta spike', () => {
  expect(shouldQuitWhenAllWindowsClosed('win32', true)).toBe(false)
  expect(shouldQuitWhenAllWindowsClosed('win32', false)).toBe(true)
  expect(shouldQuitWhenAllWindowsClosed('darwin', false)).toBe(false)
})
