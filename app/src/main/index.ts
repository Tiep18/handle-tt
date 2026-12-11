import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { createMainWindowOptions } from './window/createMainWindow'
import { existsSync } from 'node:fs'
import { authorizeMetaInElectron } from './meta/electronOAuthWindow'
import { parseSpikeConfig, runMetaSpike } from './meta/spikeRunner'
import { shouldQuitWhenAllWindowsClosed } from './runtimeMode'
import { ImportQueue } from './import/importQueue'
import { registerImport } from './import/registerImport'
import { Scheduler } from './scheduler/scheduler'
import { metaPublisher } from './scheduler/metaPublisher'

const isMetaSpike = process.argv.includes('--meta-spike')
const primaryInstance = isMetaSpike || app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()
let workspaceWindow: BrowserWindow | null = null

function createWindow(): void {
  const mainWindow = new BrowserWindow(createMainWindowOptions())
  workspaceWindow = mainWindow
  mainWindow.on('closed', () => {
    workspaceWindow = null
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault()
  })

  mainWindow.webContents.setWindowOpenHandler(() => {
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  if (!primaryInstance) return
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  if (isMetaSpike) {
    try {
      if (existsSync('.env')) process.loadEnvFile('.env')
      await runMetaSpike(parseSpikeConfig(process.env), authorizeMetaInElectron)
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Meta spike failed')
      process.exitCode = 1
    } finally {
      app.quit()
    }
    return
  }

  if (existsSync('.env')) process.loadEnvFile('.env')
  const queue = new ImportQueue(join(app.getPath('userData'), 'import-queue.sqlite'))
  registerImport(queue, () => workspaceWindow)
  const scheduler = new Scheduler(queue, (id) => metaPublisher(queue, id))
  scheduler.start()
  let stopped = false
  let stopping = false
  app.on('before-quit', (event) => {
    if (stopped) return
    event.preventDefault()
    if (stopping) return
    stopping = true
    void scheduler
      .stop()
      .catch(() => console.error('Scheduler shutdown failed'))
      .finally(() => {
        queue.close()
        stopped = true
        app.quit()
      })
  })
  app.on('second-instance', () => {
    if (workspaceWindow?.isMinimized()) workspaceWindow.restore()
    workspaceWindow?.focus()
  })

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (shouldQuitWhenAllWindowsClosed(process.platform, isMetaSpike)) {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
