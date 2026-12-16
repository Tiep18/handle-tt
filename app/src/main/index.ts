import { app, BrowserWindow, powerMonitor, safeStorage } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { createMainWindowOptions } from './window/createMainWindow'
import { existsSync } from 'node:fs'
import { authorizeMetaInElectron } from './meta/electronOAuthWindow'
import { parseSpikeConfig, runMetaSpike } from './meta/spikeRunner'
import { shouldHideWorkspace, shouldQuitWhenAllWindowsClosed } from './runtimeMode'
import { ImportQueue } from './import/importQueue'
import { registerImport } from './import/registerImport'
import { Scheduler } from './scheduler/scheduler'
import { canStoreCredentials } from './scheduler/metaPublisher'
import { publishDispatcher } from './scheduler/publishDispatcher'
import { createWorkspaceTray } from './tray'
import { createDesktopNotifier } from './desktopNotifications'
import { shouldOpenWorkspace } from './desktopOperations'
import { migrateLegacyUserData } from './legacyUserData'

const isMetaSpike = process.argv.includes('--meta-spike')
const primaryInstance = isMetaSpike || app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()
let workspaceWindow: BrowserWindow | null = null
let shouldHideOnClose = (): boolean => false

function createWindow(): void {
  const mainWindow = new BrowserWindow(createMainWindowOptions())
  workspaceWindow = mainWindow
  mainWindow.on('close', (event) => {
    if (!shouldHideOnClose()) return
    event.preventDefault()
    mainWindow.hide()
  })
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

function showWorkspace(): void {
  if (!workspaceWindow) {
    createWindow()
    return
  }
  if (workspaceWindow.isMinimized()) workspaceWindow.restore()
  workspaceWindow.show()
  workspaceWindow.focus()
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  if (!primaryInstance) return
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.handlett.app')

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

  const userDataDir = app.getPath('userData')
  try {
    migrateLegacyUserData(userDataDir, join(app.getPath('appData'), 'app'))
  } catch {
    console.error('Legacy user data migration failed')
  }

  const userConfig = join(userDataDir, '.env')
  if (existsSync(userConfig)) process.loadEnvFile(userConfig)
  else if (!app.isPackaged && existsSync('.env')) process.loadEnvFile('.env')
  const secretCrypto = {
    canStore: canStoreCredentials,
    encrypt: (raw: string): Buffer => safeStorage.encryptString(raw)
  }
  const queue = new ImportQueue(join(userDataDir, 'import-queue.sqlite'))
  queue.appSettings(process.env, secretCrypto)
  let stopped = false
  let stopping = false
  const openWorkspace = (): void => {
    if (!stopping) showWorkspace()
  }
  const notify = createDesktopNotifier(
    () => !stopping && queue.notificationsEnabled(),
    openWorkspace
  )
  const notifyPaused = (): void => notify({ kind: 'paused' })
  const tray = createWorkspaceTray(queue, openWorkspace, notifyPaused)
  shouldHideOnClose = () =>
    shouldHideWorkspace(Boolean(tray) && !stopping && queue.keepInTray(), stopping)
  const scheduler = new Scheduler(queue, (id) => publishDispatcher(queue, id), notify)
  registerImport(
    queue,
    () => workspaceWindow,
    Boolean(tray),
    notifyPaused,
    () => scheduler.onResume(),
    { secretCrypto }
  )
  powerMonitor.on('resume', () => {
    if (!stopping) scheduler.onResume()
  })
  scheduler.start()
  app.on('before-quit', (event) => {
    if (stopped) return
    event.preventDefault()
    if (stopping) return
    stopping = true
    void scheduler
      .stop()
      .catch(() => console.error('Scheduler shutdown failed'))
      .finally(() => {
        tray?.destroy()
        queue.close()
        stopped = true
        app.quit()
      })
  })
  app.on('second-instance', () => {
    if (!stopping) showWorkspace()
  })

  if (shouldOpenWorkspace(process.argv, app.isPackaged && Boolean(tray) && queue.keepInTray())) {
    createWindow()
  }

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (!stopping) showWorkspace()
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
