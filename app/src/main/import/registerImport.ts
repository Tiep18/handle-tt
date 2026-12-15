import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { z } from 'zod'
import { MetaAuthService } from '../meta/metaAuthService'
import { authorizeMetaInElectron } from '../meta/electronOAuthWindow'
import type { ChannelInput, ImportPreview, SchedulerSettings } from '../../shared/importTypes'
import { ImportQueue } from './importQueue'
import { maxImportRows, readImport } from './readImport'
import { channelScheduleSchema } from './channelSchedule'
import { canStoreCredentials, encryptCredentials } from '../scheduler/metaPublisher'
import { resumeInstagram } from '../scheduler/resumeInstagram'
import { loginLaunchOptions } from '../desktopOperations'

const selection = z.object({
  id: z.uuid(),
  acceptWarnings: z.boolean(),
  rows: z
    .array(
      z.object({
        rowNumber: z.number().int().min(2),
        channelIds: z.array(z.string().max(128)).min(1).max(100)
      })
    )
    .min(1)
    .max(maxImportRows)
})

export function registerImport(
  queue: ImportQueue,
  getWindow: () => BrowserWindow | null,
  trayAvailable: boolean,
  notifyPaused: () => void
): void {
  let preview: ImportPreview | null = null
  let busy = false

  function register<T>(name: string, run: (window: BrowserWindow, input: unknown) => T): void {
    ipcMain.handle(`import:${name}`, (event, input: unknown) => {
      const window = getWindow()
      if (
        !window ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame
      )
        throw new Error('IPC sender rejected')
      return run(window, input)
    })
  }

  async function exclusive<T>(action: () => Promise<T>): Promise<T> {
    if (busy) throw new Error('Ứng dụng đang xử lý một yêu cầu khác.')
    busy = true
    try {
      return await action()
    } finally {
      busy = false
    }
  }

  register('channels', () => queue.channels())
  register('queue', () => queue.list())
  register('resumeInstagram', (_window, input) =>
    exclusive(() => resumeInstagram(queue, z.number().int().positive().parse(input)))
  )
  register('channelSchedule', (_window, input) =>
    queue.channelSchedule(z.string().max(128).parse(input))
  )
  register('setChannelSchedule', (_window, input) => {
    const { id, settings } = z
      .object({ id: z.string().max(128), settings: channelScheduleSchema })
      .parse(input)
    return queue.setChannelSchedule(id, settings)
  })
  register('moveScheduled', (_window, input) => {
    const { id, scheduledAt } = z
      .object({ id: z.number().int().positive(), scheduledAt: z.iso.datetime() })
      .parse(input)
    queue.moveScheduled(id, scheduledAt)
  })
  register('cancelScheduled', (_window, input) => {
    if (!queue.cancelScheduled(z.number().int().positive().parse(input))) {
      throw new Error('Chỉ có thể hủy bài đang chờ.')
    }
  })
  const login = loginLaunchOptions(process.platform, app.isPackaged, process.execPath)
  const schedulerSettings = (): SchedulerSettings => ({
    enabled: queue.schedulerEnabled(),
    connectedChannels: queue.connectedChannels(),
    trayAvailable,
    keepInTray: trayAvailable && queue.keepInTray(),
    loginAvailable: Boolean(login),
    openAtLogin: login ? app.getLoginItemSettings(login).openAtLogin : false,
    notifications: queue.notificationsEnabled()
  })
  register('scheduler', schedulerSettings)
  register('setOpenAtLogin', (_window, input) => {
    if (!login) throw new Error('Khởi động cùng Windows chỉ có trong bản đã đóng gói.')
    app.setLoginItemSettings({ ...login, openAtLogin: z.boolean().parse(input) })
    return schedulerSettings()
  })
  register('setNotifications', (_window, input) => {
    queue.setNotificationsEnabled(z.boolean().parse(input))
    return schedulerSettings()
  })
  register('setKeepInTray', (_window, input) => {
    if (!trayAvailable) throw new Error('Khay hệ thống không khả dụng.')
    queue.setKeepInTray(z.boolean().parse(input))
    return schedulerSettings()
  })
  register('setScheduler', (_window, input) => {
    const enabled = z.boolean().parse(input)
    if (enabled && (!canStoreCredentials() || !queue.connectedChannels())) {
      throw new Error('Kết nối lại Meta để cấp quyền đăng bài trước khi bật lịch.')
    }
    const wasEnabled = queue.schedulerEnabled()
    queue.setSchedulerEnabled(enabled)
    if (wasEnabled && !enabled) notifyPaused()
    return schedulerSettings()
  })
  register('retryComment', (_window, input) => {
    if (!queue.retryComment(z.number().int().positive().parse(input))) {
      throw new Error('Bình luận này không còn ở trạng thái có thể thử lại.')
    }
  })
  register('connect', () =>
    exclusive(async () => {
      const {
        META_APP_ID: appId,
        META_CONFIG_ID: configId,
        META_GRAPH_VERSION: graphVersion
      } = process.env
      if (!appId || !configId || !graphVersion || !/^v\d+\.\d+$/.test(graphVersion)) {
        throw new Error('Kiểm tra META_APP_ID, META_CONFIG_ID và META_GRAPH_VERSION trong .env.')
      }
      if (!canStoreCredentials()) throw new Error('Hệ điều hành chưa có kho lưu token an toàn.')
      const { pages, userAccessToken } = await new MetaAuthService(
        { appId, configId, graphVersion },
        { authorize: authorizeMetaInElectron }
      ).connect()
      const channels: ChannelInput[] = []
      const credentials = new Map<string, Buffer>()
      for (const page of pages) {
        if (!page.accessToken) continue
        const encrypted = encryptCredentials({
          graphVersion,
          pageToken: page.accessToken,
          userToken: userAccessToken
        })
        credentials.set(`facebook:${page.id}`, encrypted)
        channels.push({ id: `facebook:${page.id}`, name: page.name, platform: 'facebook' })
        if (page.instagramAccountId) {
          credentials.set(`instagram:${page.instagramAccountId}`, encrypted)
          channels.push({
            id: `instagram:${page.instagramAccountId}`,
            name: `Instagram · ${page.name}`,
            platform: 'instagram'
          })
        }
      }
      if (!channels.length)
        throw new Error('Meta chưa trả về kênh nào. Kiểm tra quyền và Trang đã chọn.')
      queue.saveChannels(channels, credentials)
      return queue.channels()
    })
  )
  register('preview', (window) =>
    exclusive(async () => {
      const workbook = await dialog.showOpenDialog(window, {
        title: 'Chọn file Excel',
        properties: ['openFile'],
        filters: [{ name: 'Excel', extensions: ['xlsx'] }]
      })
      if (workbook.canceled) return null
      const folder = await dialog.showOpenDialog(window, {
        title: 'Chọn thư mục chứa video',
        properties: ['openDirectory']
      })
      if (folder.canceled) return null
      const rows = await readImport(workbook.filePaths[0], folder.filePaths[0])
      preview = { id: randomUUID(), rows }
      return preview
    })
  )
  register('save', (_window, input) =>
    exclusive(async () => {
      const request = selection.parse(input)
      if (!preview || request.id !== preview.id) throw new Error('Bản xem trước đã hết hạn.')
      const assignments = new Map(request.rows.map((row) => [row.rowNumber, row.channelIds]))
      if (assignments.size !== request.rows.length)
        throw new Error('Một dòng đã được chọn nhiều lần.')
      const rows = preview.rows.filter((row) => assignments.has(row.rowNumber))
      if (rows.length !== assignments.size) throw new Error('Có dòng không thuộc bản xem trước.')
      const entries: Parameters<ImportQueue['add']>[1] = []
      for (const row of rows) {
        if (row.error || !row.videoPath) throw new Error(`Dòng ${row.rowNumber} có lỗi.`)
        if (row.warning && !request.acceptWarnings)
          throw new Error('Cần xác nhận các cảnh báo video.')
        const video = await stat(row.videoPath).catch(() => null)
        if (!video?.isFile())
          throw new Error(`Video của dòng ${row.rowNumber} không còn ở đường dẫn đã chọn.`)
        entries.push({
          videoPath: row.videoPath,
          caption: row.caption,
          comment: row.comment,
          channelIds: assignments.get(row.rowNumber)!
        })
      }
      return queue.add(request.id, entries)
    })
  )
}
