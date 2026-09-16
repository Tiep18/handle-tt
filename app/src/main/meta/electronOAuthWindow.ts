import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import { parseMetaDesktopRedirect } from './desktopOAuth'
import type { MetaAuthorizationRequest } from './metaAuthService'

export function authorizeMetaInElectron(request: MetaAuthorizationRequest): Promise<string> {
  return new Promise((resolve, reject) => {
    const loginWindow = new BrowserWindow({
      width: 720,
      height: 760,
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        partition: `meta-oauth-${randomUUID()}`,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    let settled = false

    const finish = (result: ReturnType<typeof parseMetaDesktopRedirect>): void => {
      if (result.status === 'unrelated' || settled) return
      settled = true
      loginWindow.close()
      if (result.status === 'success') resolve(result.accessToken)
      else reject(new Error(result.message))
    }
    const inspect = (url: string): boolean => {
      try {
        const result = parseMetaDesktopRedirect(url, request.redirectUri, request.expectedState)
        finish(result)
        return result.status !== 'unrelated'
      } catch {
        // Ignore intermediate browser URLs that are not valid absolute redirects.
        return false
      }
    }

    loginWindow.webContents.on('will-redirect', (event, url) => {
      if (inspect(url)) event.preventDefault()
    })
    loginWindow.webContents.on('will-navigate', (event, url) => {
      if (inspect(url)) event.preventDefault()
    })
    loginWindow.webContents.on('did-navigate', (_event, url) => inspect(url))
    loginWindow.webContents.on('did-navigate-in-page', (_event, url) => inspect(url))
    loginWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    loginWindow.once('ready-to-show', () => loginWindow.show())
    loginWindow.once('closed', () => {
      if (!settled) reject(new Error('Meta login window was closed'))
    })
    void loginWindow.loadURL(request.url.toString()).catch((error: unknown) => {
      if (settled) return
      settled = true
      reject(error instanceof Error ? error : new Error('Unable to open Meta login'))
    })
  })
}
