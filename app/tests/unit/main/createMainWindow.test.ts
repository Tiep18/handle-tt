import { describe, expect, it } from 'vitest'
import { createMainWindowOptions } from '../../../src/main/window/createMainWindow'

describe('createMainWindowOptions', () => {
  it('isolates the renderer from privileged Electron APIs', () => {
    const options = createMainWindowOptions()

    expect(options.webPreferences?.contextIsolation).toBe(true)
    expect(options.webPreferences?.sandbox).toBe(true)
    expect(options.webPreferences?.nodeIntegration).toBe(false)
    expect(options.webPreferences?.webSecurity).toBe(true)
  })
})
