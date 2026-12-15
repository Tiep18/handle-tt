import { app, Menu, Tray, nativeImage } from 'electron'
import { join } from 'node:path'
import type { ImportQueue } from './import/importQueue'

export function createWorkspaceTray(
  queue: ImportQueue,
  showWindow: () => void,
  notifyPaused: () => void
): Tray | null {
  if (process.platform !== 'win32') return null
  const icon = nativeImage.createFromPath(join(__dirname, '../../resources/icon.png'))
  if (icon.isEmpty()) return null
  const tray = new Tray(icon.resize({ width: 24, height: 24 }))
  tray.setToolTip('Lịch đăng Reel')
  tray.on('click', showWindow)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Mở lịch đăng Reel', click: showWindow },
      {
        label: 'Tạm dừng tự động đăng',
        click: () => {
          if (!queue.schedulerEnabled()) return
          queue.setSchedulerEnabled(false)
          notifyPaused()
        }
      },
      { type: 'separator' },
      { label: 'Thoát ứng dụng', click: () => app.quit() }
    ])
  )
  return tray
}
