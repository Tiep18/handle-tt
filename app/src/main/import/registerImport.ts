import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, dialog, ipcMain, safeStorage, type BrowserWindow } from 'electron'
import { z } from 'zod'
import { validateContentForPlatforms } from '../../shared/contentFormat'
import {
  findDuplicateChannelRows,
  findSamePlatformMultiChannelRows,
  normalizeVideoBasename
} from '../../shared/importWarnings'
import { connectMetaAccount } from '../meta/connectAccount'
import { connectYoutubeAccount } from '../youtube/connectYoutubeAccount'
import type { ImportPreview, SchedulerSettings } from '../../shared/importTypes'
import { ImportQueue, type SecretCrypto } from './importQueue'
import { maxImportRows, readImport } from './readImport'
import { channelScheduleSchema } from './channelSchedule'
import { canStoreCredentials } from '../scheduler/metaPublisher'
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

const connectionIdSchema = z.string().trim().min(1).max(128)
const connectAccountConfigSchema = z
  .object({
    appId: z.string().trim().max(128),
    configId: z.string().trim().max(128),
    graphVersion: z.string().trim().max(32)
  })
  .optional()
const connectYoutubeConfigSchema = z
  .object({
    clientId: z.string().trim().max(256),
    clientSecret: z.string().trim().max(512)
  })
  .optional()
const youtubeOptionsSchema = z.object({
  privacyStatus: z.enum(['public', 'unlisted', 'private']),
  madeForKids: z.boolean()
})
const appSettingsPatchSchema = z.object({
  defaultMetaAppId: z.string().trim().max(128).optional(),
  defaultMetaConfigId: z.string().trim().max(128).optional(),
  defaultMetaGraphVersion: z
    .string()
    .trim()
    .max(32)
    .refine((value) => value === '' || /^v\d+\.\d+$/.test(value), {
      message: 'Graph API Version phải có dạng v26.0.'
    })
    .optional(),
  defaultYoutubeClientId: z.string().trim().max(256).optional(),
  defaultYoutubeClientSecret: z.string().trim().max(512).optional(),
  maxConcurrentUploads: z.number().int().min(1).max(5).optional()
})
const auditFilterSchema = z
  .object({
    connectionId: z.string().max(128).optional(),
    channelId: z.string().max(128).optional(),
    queueItemId: z.number().int().positive().optional(),
    level: z.enum(['info', 'warning', 'error', 'warning_or_error']).optional(),
    category: z.enum(['auth', 'import', 'schedule', 'publish', 'comment', 'system']).optional(),
    limit: z.number().int().min(1).max(2000).optional()
  })
  .optional()
const previewPathSchema = z.object({
  filePath: z.string().trim().max(4096),
  preferredChannelId: z.string().trim().min(1).max(128).optional()
})
const bulkQueueIdsSchema = z.array(z.number().int().positive()).min(1).max(500)
const reorderChannelItemSchema = z.object({
  id: z.number().int().positive(),
  direction: z.enum(['up', 'down'])
})

export interface RegisterImportDeps {
  connectMetaAccount?: typeof connectMetaAccount
  connectYoutubeAccount?: typeof connectYoutubeAccount
  secretCrypto?: SecretCrypto
  readImport?: typeof readImport
}

export function registerImport(
  queue: ImportQueue,
  getWindow: () => BrowserWindow | null,
  trayAvailable: boolean,
  notifyPaused: () => void,
  onResumeScheduler?: () => void,
  deps?: RegisterImportDeps
): void {
  const connectMeta = deps?.connectMetaAccount ?? connectMetaAccount
  const connectYoutube = deps?.connectYoutubeAccount ?? connectYoutubeAccount
  const secretCrypto: SecretCrypto = deps?.secretCrypto ?? {
    canStore: canStoreCredentials,
    encrypt: (raw: string) => safeStorage.encryptString(raw)
  }
  const readImportImpl = deps?.readImport ?? readImport
  let preview: ImportPreview | null = null
  let previewWorkbookDir: string | null = null
  let previewPreferredChannelId: string | undefined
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
  register('connections', () => queue.listConnections())
  register('setChannelEnabled', (_window, input) => {
    const { channelId, enabled } = z
      .object({
        channelId: z.string().trim().min(1).max(128),
        enabled: z.boolean()
      })
      .parse(input)
    return queue.setChannelEnabled(channelId, enabled)
  })
  register('setChannelYoutubeOptions', (_window, input) => {
    const { channelId, options } = z
      .object({
        channelId: z.string().trim().min(1).max(128),
        options: youtubeOptionsSchema
      })
      .parse(input)
    return queue.setChannelYoutubeOptions(channelId, options)
  })
  register('appSettings', () => queue.appSettings(process.env, secretCrypto))
  register('updateAppSettings', (_window, input) =>
    queue.updateAppSettings(appSettingsPatchSchema.parse(input), secretCrypto)
  )
  register('auditEvents', (_window, input) => queue.listAuditEvents(auditFilterSchema.parse(input)))
  register('queue', () => queue.list())
  register('updateScheduled', (_window, input) => {
    const { id, title, description, tags, caption, comment } = z
      .object({
        id: z.number().int().positive(),
        title: z.string().max(10_000).optional(),
        description: z.string().max(10_000).optional(),
        tags: z.union([z.string().max(10_000), z.array(z.string().max(500)).max(500)]).optional(),
        caption: z.string().max(10_000).optional(),
        comment: z.string().max(10_000)
      })
      .refine(
        (data) =>
          data.title !== undefined ||
          data.description !== undefined ||
          data.tags !== undefined ||
          data.caption !== undefined,
        { message: 'Thiếu nội dung cập nhật.' }
      )
      .parse(input)
    return queue.updateScheduledItem(id, { title, description, tags, caption, comment })
  })
  register('unlockScheduled', (_window, input) =>
    queue.unlockScheduledItem(z.number().int().positive().parse(input))
  )
  register('requeueReview', (_window, input) =>
    queue.requeueReviewItem(z.number().int().positive().parse(input))
  )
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
  register('applyScheduleBulk', (_window, input) => {
    const { settings, channelIds, includePaused } = z
      .object({
        settings: channelScheduleSchema,
        channelIds: z.array(z.string().trim().min(1).max(128)).min(1).max(500),
        includePaused: z.boolean().optional()
      })
      .parse(input)
    queue.applyChannelScheduleBulk(settings, channelIds, { includePaused })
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
  register('cancelBulk', (_window, input) => queue.cancelBulk(bulkQueueIdsSchema.parse(input)))
  register('requeueReviewBulk', (_window, input) =>
    queue.requeueReviewBulk(bulkQueueIdsSchema.parse(input))
  )
  register('reorderChannelItem', (_window, input) => {
    const { id, direction } = reorderChannelItemSchema.parse(input)
    return queue.reorderChannelItem(id, direction)
  })
  register('shuffleChannelQueue', (_window, input) =>
    queue.shuffleChannelQueue(z.string().trim().min(1).max(128).parse(input))
  )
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
    if (enabled && (!secretCrypto.canStore() || !queue.connectedChannels())) {
      throw new Error('Kết nối lại tài khoản để cấp quyền đăng bài trước khi bật lịch.')
    }
    const wasEnabled = queue.schedulerEnabled()
    queue.setSchedulerEnabled(enabled)
    if (wasEnabled && !enabled) notifyPaused()
    if (!wasEnabled && enabled) onResumeScheduler?.()
    return schedulerSettings()
  })
  register('retryComment', (_window, input) => {
    if (!queue.retryComment(z.number().int().positive().parse(input))) {
      throw new Error('Bình luận này không còn ở trạng thái có thể thử lại.')
    }
  })
  register('connect', () =>
    exclusive(async () => {
      await connectMeta(queue, { env: process.env })
      return queue.channels()
    })
  )
  register('connectAccount', (_window, input) => {
    const config = connectAccountConfigSchema.parse(input)
    return exclusive(() => connectMeta(queue, { config, env: process.env }))
  })
  register('connectYoutubeAccount', (_window, input) => {
    const config = connectYoutubeConfigSchema.parse(input)
    return exclusive(() =>
      connectYoutube(queue, {
        config,
        env: process.env,
        ...(deps?.secretCrypto
          ? { canStore: deps.secretCrypto.canStore, encryptString: deps.secretCrypto.encrypt }
          : {})
      })
    )
  })
  register('reconnectConnection', (_window, input) => {
    const connectionId = connectionIdSchema.parse(input)
    return exclusive(async () => {
      const existing = queue.listConnections().find((item) => item.id === connectionId)
      if (!existing) throw new Error('Không tìm thấy kết nối cần kết nối lại.')
      const result =
        existing.provider === 'youtube'
          ? await connectYoutube(queue, {
              connectionId,
              env: process.env,
              ...(deps?.secretCrypto
                ? { canStore: deps.secretCrypto.canStore, encryptString: deps.secretCrypto.encrypt }
                : {})
            })
          : await connectMeta(queue, { connectionId, env: process.env })
      onResumeScheduler?.()
      return result
    })
  })
  register('disconnectConnection', (_window, input) => {
    const connectionId = connectionIdSchema.parse(input)
    const existing = queue.listConnections().find((item) => item.id === connectionId)
    if (!existing) throw new Error('Không tìm thấy kết nối.')
    queue.disconnectConnection(connectionId)
    const providerLabel = existing.provider === 'youtube' ? 'YouTube' : 'Meta'
    const appLabel = existing.provider === 'youtube' ? 'Client ID' : 'App'
    queue.recordAudit({
      level: 'info',
      category: 'auth',
      connectionId,
      summary: `Ngắt kết nối tài khoản ${providerLabel}: ${existing.name}`,
      detail: `${appLabel} ${existing.appId}`
    })
  })
  async function buildPreview(
    window: BrowserWindow,
    workbookPath: string,
    preferredChannelId: string | undefined,
    autoUseSiblingVideos: boolean
  ): Promise<ImportPreview | null> {
    const workbookDir = dirname(workbookPath)
    const siblingVideosDir = join(workbookDir, 'videos')
    const siblingVideosStat = await stat(siblingVideosDir).catch(() => null)
    const hasSiblingVideos = Boolean(siblingVideosStat?.isDirectory())

    let videosDir: string
    if (autoUseSiblingVideos && hasSiblingVideos) {
      videosDir = siblingVideosDir
    } else {
      const folder = await dialog.showOpenDialog(window, {
        title: 'Chọn thư mục chứa video',
        defaultPath: hasSiblingVideos ? siblingVideosDir : workbookDir,
        properties: ['openDirectory']
      })
      if (folder.canceled) return null
      videosDir = folder.filePaths[0]
    }

    const rows = await readImportImpl(workbookPath, videosDir)
    const existingByFilename = queue.findExistingByFilename(rows.map((row) => row.filename))
    const enrichedRows = rows.map((row) => {
      const existingByChannel = existingByFilename.get(normalizeVideoBasename(row.filename))
      return existingByChannel ? { ...row, existingByChannel } : row
    })
    preview = { id: randomUUID(), rows: enrichedRows }
    previewWorkbookDir = workbookDir
    previewPreferredChannelId = preferredChannelId
    return preview
  }

  register('preview', (window, input) =>
    exclusive(async () => {
      const preferredChannelId = z.string().trim().min(1).max(128).optional().parse(input)
      const savedDir = preferredChannelId
        ? (queue.channels().find((channel) => channel.id === preferredChannelId)?.lastImportDir ??
          null)
        : null
      const defaultPath = savedDir && existsSync(savedDir) ? savedDir : undefined
      const workbook = await dialog.showOpenDialog(window, {
        title: 'Chọn file Excel',
        ...(defaultPath ? { defaultPath } : {}),
        properties: ['openFile'],
        filters: [{ name: 'Excel', extensions: ['xlsx'] }]
      })
      if (workbook.canceled) return null
      return await buildPreview(window, workbook.filePaths[0], preferredChannelId, false)
    })
  )
  register('previewPath', (window, input) =>
    exclusive(async () => {
      const { filePath, preferredChannelId } = previewPathSchema.parse(input)
      if (!filePath) throw new Error('Không đọc được đường dẫn file Excel.')
      if (!filePath.toLowerCase().endsWith('.xlsx')) {
        throw new Error('Chỉ hỗ trợ file Excel (.xlsx).')
      }
      const workbookStat = await stat(filePath).catch(() => null)
      if (!workbookStat?.isFile()) {
        throw new Error('Không tìm thấy file Excel đã chọn.')
      }
      return await buildPreview(window, filePath, preferredChannelId, true)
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
      const channelById = new Map(queue.channels().map((channel) => [channel.id, channel]))
      const entries: Parameters<ImportQueue['add']>[1] = []
      for (const row of rows) {
        if (row.error || !row.videoPath) throw new Error(`Dòng ${row.rowNumber} có lỗi.`)
        const channelIds = assignments.get(row.rowNumber)!
        const platforms = channelIds.map((channelId) => {
          const channel = channelById.get(channelId)
          if (!channel) throw new Error('Kênh đã chọn không tồn tại.')
          return channel.platform
        })
        const platformCheck = validateContentForPlatforms(
          {
            title: row.title ?? '',
            description: row.description ?? row.caption,
            tags: row.tags ?? [],
            legacyFormat: Boolean(row.legacyFormat)
          },
          platforms
        )
        if (platformCheck.error) {
          throw new Error(`Dòng ${row.rowNumber}: ${platformCheck.error}`)
        }
        if ((row.warning || platformCheck.warning) && !request.acceptWarnings) {
          throw new Error('Cần xác nhận các cảnh báo video.')
        }
        const video = await stat(row.videoPath).catch(() => null)
        if (!video?.isFile())
          throw new Error(`Video của dòng ${row.rowNumber} không còn ở đường dẫn đã chọn.`)
        entries.push({
          videoPath: row.videoPath,
          title: row.title,
          description: row.description ?? row.caption,
          tags: row.tags,
          caption: row.caption,
          comment: row.comment,
          channelIds
        })
      }
      const samePlatformRows = findSamePlatformMultiChannelRows(
        rows,
        (rowNumber) => assignments.get(rowNumber) ?? [],
        channelById
      )
      if (samePlatformRows.length > 0 && !request.acceptWarnings) {
        throw new Error('Cần xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng.')
      }
      const duplicateRows = findDuplicateChannelRows(
        rows,
        (rowNumber) => assignments.get(rowNumber) ?? [],
        channelById
      )
      if (duplicateRows.length > 0 && !request.acceptWarnings) {
        throw new Error('Cần xác nhận đăng lại video đã có trên kênh.')
      }
      const count = queue.add(request.id, entries)
      const selectedChannelIds = new Set<string>()
      for (const entry of entries) {
        for (const channelId of entry.channelIds) {
          selectedChannelIds.add(channelId)
        }
      }
      queue.recordAudit({
        level: 'info',
        category: 'import',
        channelId: selectedChannelIds.size === 1 ? [...selectedChannelIds][0] : null,
        summary: `Nhập ${entries.length} video từ Excel (${count} mục xếp lịch)`,
        detail: `${selectedChannelIds.size} kênh: ${[...selectedChannelIds].join(', ')}`
      })
      if (previewWorkbookDir) {
        const channelIds = new Set(selectedChannelIds)
        if (
          previewPreferredChannelId &&
          queue.channels().some((channel) => channel.id === previewPreferredChannelId)
        ) {
          channelIds.add(previewPreferredChannelId)
        }
        for (const channelId of channelIds) {
          queue.setChannelLastImportDir(channelId, previewWorkbookDir)
        }
      }
      return count
    })
  )
}
