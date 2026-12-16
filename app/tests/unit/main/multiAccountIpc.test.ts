import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { YoutubeOAuthCredentials } from '../../../src/main/youtube/youtubeOAuth'

const electronState = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => unknown>(),
  authorize:
    vi.fn<(request: { url: URL; redirectUri: string; expectedState: string }) => Promise<string>>(),
  authorizeYoutube:
    vi.fn<(opts: { clientId: string; clientSecret: string }) => Promise<YoutubeOAuthCredentials>>(),
  showOpenDialog:
    vi.fn<
      (
        window: unknown,
        options: { defaultPath?: string; properties?: string[]; title?: string }
      ) => Promise<{ canceled: boolean; filePaths: string[] }>
    >(),
  encryptionAvailable: true
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings: () => undefined
  },
  dialog: {
    showOpenDialog: electronState.showOpenDialog
  },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown) => unknown) => {
      electronState.handlers.set(channel, handler)
    }
  },
  safeStorage: {
    isEncryptionAvailable: () => electronState.encryptionAvailable,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf8'),
    decryptString: (buffer: Buffer) => {
      const text = buffer.toString('utf8')
      if (!text.startsWith('enc:')) throw new Error('Invalid cipher')
      return text.slice(4)
    }
  },
  BrowserWindow: class {}
}))

vi.mock('../../../src/main/meta/electronOAuthWindow', () => ({
  authorizeMetaInElectron: electronState.authorize
}))

vi.mock('../../../src/main/youtube/youtubeOAuth', () => ({
  authorizeYoutubeInBrowser: electronState.authorizeYoutube,
  sanitizeOAuthError: (error: unknown) => (error instanceof Error ? error.message : String(error))
}))

import { ImportQueue } from '../../../src/main/import/importQueue'
import { readImport } from '../../../src/main/import/readImport'
import { registerImport } from '../../../src/main/import/registerImport'
import { connectMetaAccount } from '../../../src/main/meta/connectAccount'
import { metaPublisher } from '../../../src/main/scheduler/metaPublisher'

interface MockPage {
  id: string
  name: string
  accessToken: string
  instagramAccountId?: string
}

function createMetaFetch(
  profiles: Record<
    string,
    {
      id: string
      name: string
      pages: MockPage[]
    }
  >
): typeof fetch {
  return async (input, init) => {
    const url = new URL(input.toString())
    const headers = new Headers(init?.headers)
    const auth = headers.get('Authorization') ?? ''
    const userToken = auth.replace(/^Bearer\s+/i, '')
    const profile = profiles[userToken]
    if (!profile) {
      return Response.json({ error: { message: 'Unknown token' } }, { status: 401 })
    }
    if (url.pathname.endsWith('/me')) {
      return Response.json({ id: profile.id, name: profile.name })
    }
    if (url.pathname.endsWith('/me/permissions')) {
      return Response.json({
        data: [
          { permission: 'pages_show_list', status: 'granted' },
          { permission: 'pages_manage_posts', status: 'granted' }
        ]
      })
    }
    if (url.pathname.endsWith('/me/accounts')) {
      return Response.json({
        data: profile.pages.map((page) => ({
          id: page.id,
          name: page.name,
          access_token: page.accessToken,
          tasks: ['CREATE_CONTENT', 'MODERATE'],
          ...(page.instagramAccountId
            ? { instagram_business_account: { id: page.instagramAccountId } }
            : {})
        }))
      })
    }
    return Response.json({ error: { message: 'Unexpected path' } }, { status: 404 })
  }
}

describe('multi-account Meta auth orchestration and IPC', () => {
  beforeEach(() => {
    electronState.handlers.clear()
    electronState.authorize.mockReset()
    electronState.authorizeYoutube.mockReset()
    electronState.showOpenDialog.mockReset()
    electronState.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    electronState.encryptionAvailable = true
  })

  it('connects multiple accounts independently with distinct appId/configId and isolated channels', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      const fetchImpl = createMetaFetch({
        'user-token-1': {
          id: 'user-1',
          name: 'Alice Nguyen',
          pages: [
            {
              id: 'page-1',
              name: 'Alice Page',
              accessToken: 'page-token-1',
              instagramAccountId: 'ig-1'
            }
          ]
        },
        'user-token-2': {
          id: 'user-2',
          name: 'Bob Tran',
          pages: [{ id: 'page-2', name: 'Bob Page', accessToken: 'page-token-2' }]
        }
      })

      const res1 = await connectMetaAccount(queue, {
        config: { appId: 'app-1', configId: 'cfg-1', graphVersion: 'v26.0' },
        authorize: async () => 'user-token-1',
        fetchImpl
      })
      const res2 = await connectMetaAccount(queue, {
        config: { appId: 'app-2', configId: 'cfg-2', graphVersion: 'v26.0' },
        authorize: async () => 'user-token-2',
        fetchImpl
      })

      expect(res1.connection).toMatchObject({
        id: 'meta:user-1',
        metaUserId: 'user-1',
        name: 'Alice Nguyen',
        appId: 'app-1',
        configId: 'cfg-1',
        status: 'active'
      })
      expect(res2.connection).toMatchObject({
        id: 'meta:user-2',
        metaUserId: 'user-2',
        name: 'Bob Tran',
        appId: 'app-2',
        configId: 'cfg-2',
        status: 'active'
      })

      const connections = queue.listConnections()
      expect(connections).toHaveLength(2)
      expect(connections.map((c) => `${c.id}:${c.appId}:${c.configId}`)).toEqual([
        'meta:user-1:app-1:cfg-1',
        'meta:user-2:app-2:cfg-2'
      ])

      const channels = queue.channels()
      expect(channels.find((c) => c.id === 'facebook:page-1')?.connectionId).toBe('meta:user-1')
      expect(channels.find((c) => c.id === 'instagram:ig-1')).toMatchObject({
        connectionId: 'meta:user-1',
        linkedPageId: 'page-1'
      })
      expect(channels.find((c) => c.id === 'facebook:page-2')?.connectionId).toBe('meta:user-2')

      const authEvents = queue.listAuditEvents({ category: 'auth' })
      expect(authEvents).toHaveLength(2)
      const serialized = JSON.stringify(authEvents)
      expect(serialized).not.toContain('user-token-1')
      expect(serialized).not.toContain('user-token-2')
      expect(serialized).not.toContain('page-token-1')
      expect(serialized).not.toContain('page-token-2')
    } finally {
      queue.close()
    }
  })

  it('reconnects using stored appId/configId/graphVersion even when appSettings defaults changed', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      const seenAuthUrls: string[] = []
      const fetchImpl = createMetaFetch({
        'user-token-1': {
          id: 'user-1',
          name: 'Alice Nguyen',
          pages: [{ id: 'page-1', name: 'Alice Page', accessToken: 'page-token-1' }]
        },
        'user-token-1-new': {
          id: 'user-1',
          name: 'Alice Nguyen',
          pages: [{ id: 'page-1', name: 'Alice Page', accessToken: 'page-token-1-new' }]
        }
      })

      await connectMetaAccount(queue, {
        config: { appId: 'app-1', configId: 'cfg-1', graphVersion: 'v25.0' },
        authorize: async () => 'user-token-1',
        fetchImpl
      })
      queue.setConnectionStatus('meta:user-1', 'reconnect_required', 'Token expired')
      queue.updateAppSettings({
        defaultMetaAppId: 'changed-app',
        defaultMetaConfigId: 'changed-cfg',
        defaultMetaGraphVersion: 'v26.0'
      })

      const reconnected = await connectMetaAccount(queue, {
        connectionId: 'meta:user-1',
        authorize: async ({ url }) => {
          seenAuthUrls.push(url.toString())
          return 'user-token-1-new'
        },
        fetchImpl
      })

      expect(seenAuthUrls).toHaveLength(1)
      const authUrl = new URL(seenAuthUrls[0])
      expect(authUrl.pathname).toBe('/v25.0/dialog/oauth')
      expect(authUrl.searchParams.get('client_id')).toBe('app-1')
      expect(authUrl.searchParams.get('config_id')).toBe('cfg-1')
      expect(reconnected.connection).toMatchObject({
        id: 'meta:user-1',
        appId: 'app-1',
        configId: 'cfg-1',
        graphVersion: 'v25.0',
        status: 'active',
        lastError: null
      })
    } finally {
      queue.close()
    }
  })

  it('rejects reconnect when logged-in /me identity mismatches without overwriting existing connection or credentials', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      const fetchImpl = createMetaFetch({
        'user-token-1': {
          id: 'user-1',
          name: 'Alice Nguyen',
          pages: [{ id: 'page-1', name: 'Alice Page', accessToken: 'page-token-alice' }]
        },
        'user-token-2': {
          id: 'user-2',
          name: 'Bob Tran',
          pages: [{ id: 'page-1', name: 'Alice Page', accessToken: 'page-token-bob' }]
        }
      })

      await connectMetaAccount(queue, {
        config: { appId: 'app-1', configId: 'cfg-1', graphVersion: 'v26.0' },
        authorize: async () => 'user-token-1',
        fetchImpl
      })
      queue.setConnectionStatus('meta:user-1', 'reconnect_required', 'Token expired')
      const credsBefore = queue.credentials('facebook:page-1')
      const connBefore = queue.listConnections()

      await expect(
        connectMetaAccount(queue, {
          connectionId: 'meta:user-1',
          authorize: async () => 'user-token-2',
          fetchImpl
        })
      ).rejects.toThrow(/Bob Tran.*không khớp.*Alice Nguyen/i)

      expect(queue.listConnections()).toEqual(connBefore)
      expect(queue.credentials('facebook:page-1')).toEqual(credsBefore)
      expect(queue.channels().find((c) => c.id === 'facebook:page-1')?.connectionId).toBe(
        'meta:user-1'
      )

      const originalList = queue.listConnections.bind(queue)
      const listSpy = vi
        .spyOn(queue, 'listConnections')
        .mockImplementation(() =>
          originalList().map((conn) =>
            conn.id === 'meta:user-1' ? { ...conn, externalAccountId: '', metaUserId: '' } : conn
          )
        )
      await expect(
        connectMetaAccount(queue, {
          connectionId: 'meta:user-1',
          authorize: async () => 'user-token-1',
          fetchImpl
        })
      ).rejects.toThrow(/không khớp/i)
      listSpy.mockRestore()
    } finally {
      queue.close()
    }
  })

  it('reassigns shared Pages and linked Instagram channels without duplicating rows and records audit event', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      const fetchImpl = createMetaFetch({
        'user-token-1': {
          id: 'user-1',
          name: 'Alice Nguyen',
          pages: [
            {
              id: 'page-1',
              name: 'Shared Page',
              accessToken: 'page-token-1',
              instagramAccountId: 'ig-1'
            }
          ]
        },
        'user-token-2': {
          id: 'user-2',
          name: 'Bob Tran',
          pages: [
            {
              id: 'page-1',
              name: 'Shared Page',
              accessToken: 'page-token-2',
              instagramAccountId: 'ig-1'
            }
          ]
        }
      })

      await connectMetaAccount(queue, {
        config: { appId: 'app-1', configId: 'cfg-1', graphVersion: 'v26.0' },
        authorize: async () => 'user-token-1',
        fetchImpl
      })
      const second = await connectMetaAccount(queue, {
        config: { appId: 'app-2', configId: 'cfg-2', graphVersion: 'v26.0' },
        authorize: async () => 'user-token-2',
        fetchImpl
      })

      expect(second.reassignedChannelIds).toEqual(['facebook:page-1', 'instagram:ig-1'])
      expect(queue.channels()).toHaveLength(2)
      expect(queue.channels().every((c) => c.connectionId === 'meta:user-2')).toBe(true)

      const latestAudit = queue.listAuditEvents({ category: 'auth', limit: 1 })[0]
      expect(latestAudit.connectionId).toBe('meta:user-2')
      expect(latestAudit.detail).toContain('facebook:page-1')
      expect(latestAudit.detail).toContain('instagram:ig-1')
      expect(JSON.stringify(latestAudit)).not.toContain('page-token-2')
    } finally {
      queue.close()
    }
  })

  it('guards metaPublisher when channel is disabled or owning connection is inactive', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      const fetchImpl = createMetaFetch({
        'user-token-1': {
          id: 'user-1',
          name: 'Alice Nguyen',
          pages: [{ id: '1001', name: 'Alice Page', accessToken: 'page-token-1' }]
        }
      })
      await connectMetaAccount(queue, {
        config: { appId: 'app-1', configId: 'cfg-1', graphVersion: 'v26.0' },
        authorize: async () => 'user-token-1',
        fetchImpl
      })

      expect(metaPublisher(queue, 'facebook:1001')).not.toBeNull()
      expect(metaPublisher(queue, 'facebook:9999')).toBeNull()

      queue.setChannelEnabled('facebook:1001', false)
      expect(metaPublisher(queue, 'facebook:1001')).toBeNull()

      queue.setChannelEnabled('facebook:1001', true)
      expect(metaPublisher(queue, 'facebook:1001')).not.toBeNull()

      queue.setConnectionStatus('meta:user-1', 'reconnect_required', 'Expired')
      expect(metaPublisher(queue, 'facebook:1001')).toBeNull()

      queue.disconnectConnection('meta:user-1')
      expect(metaPublisher(queue, 'facebook:1001')).toBeNull()
    } finally {
      queue.close()
    }
  })

  it('exposes Zod-validated multi-account IPC handlers and logs auth audit on disconnect', async () => {
    const queue = new ImportQueue(':memory:')
    const fakeWindow = {
      webContents: { mainFrame: {} }
    }
    const invoke = async (name: string, input?: unknown): Promise<unknown> => {
      const handler = electronState.handlers.get(`import:${name}`)
      if (!handler) throw new Error(`Missing handler import:${name}`)
      return handler(
        { sender: fakeWindow.webContents, senderFrame: fakeWindow.webContents.mainFrame },
        input
      )
    }

    const originalFetch = globalThis.fetch
    globalThis.fetch = createMetaFetch({
      'ipc-user-token-1': {
        id: 'user-1',
        name: 'Alice Nguyen',
        pages: [
          {
            id: 'page-1',
            name: 'Alice Page',
            accessToken: 'ipc-page-token-1',
            instagramAccountId: 'ig-1'
          }
        ]
      }
    })

    try {
      registerImport(
        queue,
        () => fakeWindow as never,
        false,
        () => undefined
      )

      electronState.authorize.mockResolvedValueOnce('ipc-user-token-1')
      const connected = (await invoke('connectAccount', {
        appId: 'app-1',
        configId: 'cfg-1',
        graphVersion: 'v26.0'
      })) as Awaited<ReturnType<typeof connectMetaAccount>>
      expect(connected.connection.id).toBe('meta:user-1')

      expect(await invoke('connections')).toHaveLength(1)

      const disabled = (await invoke('setChannelEnabled', {
        channelId: 'instagram:ig-1',
        enabled: false
      })) as { enabled: boolean }
      expect(disabled.enabled).toBe(false)

      const updatedSettings = (await invoke('updateAppSettings', {
        defaultMetaAppId: 'default-app',
        defaultMetaConfigId: 'default-cfg',
        defaultMetaGraphVersion: 'v26.0',
        maxConcurrentUploads: 3
      })) as { maxConcurrentUploads: number; defaultMetaAppId: string }
      expect(updatedSettings.maxConcurrentUploads).toBe(3)
      expect(await invoke('appSettings')).toEqual(updatedSettings)

      await expect(invoke('updateAppSettings', { maxConcurrentUploads: 9 })).rejects.toThrow()
      await expect(invoke('disconnectConnection', '')).rejects.toThrow()

      electronState.authorize.mockResolvedValueOnce('ipc-user-token-1')
      const reconnected = (await invoke('reconnectConnection', 'meta:user-1')) as Awaited<
        ReturnType<typeof connectMetaAccount>
      >
      expect(reconnected.connection.status).toBe('active')

      await invoke('disconnectConnection', 'meta:user-1')
      expect(queue.listConnections()[0].status).toBe('disconnected')

      const authEvents = (await invoke('auditEvents', { category: 'auth' })) as Array<{
        summary: string
      }>
      expect(authEvents.length).toBeGreaterThanOrEqual(3)
      expect(authEvents[0].summary).toContain('Ngắt kết nối')
      expect(JSON.stringify(authEvents)).not.toContain('ipc-user-token-1')
      expect(JSON.stringify(authEvents)).not.toContain('ipc-page-token-1')

      electronState.authorize.mockResolvedValueOnce('ipc-user-token-1')
      const legacyChannels = (await invoke('connect')) as Array<{ id: string }>
      expect(legacyChannels.map((c) => c.id)).toEqual(['facebook:page-1', 'instagram:ig-1'])
    } finally {
      globalThis.fetch = originalFetch
      queue.close()
    }
  })

  it('migrates legacy:default channels to meta:<userId> and removes the empty legacy card on reconnect', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'handle-tt-legacy-reconnect-'))
    const filePath = join(folder, 'import-queue.sqlite')

    try {
      const raw = new DatabaseSync(filePath)
      raw.exec(`
        CREATE TABLE import_channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT NOT NULL);
        CREATE TABLE import_batches (id TEXT PRIMARY KEY, count INTEGER NOT NULL);
        CREATE TABLE import_queue (
          id INTEGER PRIMARY KEY, batchId TEXT NOT NULL REFERENCES import_batches(id),
          channelId TEXT NOT NULL REFERENCES import_channels(id), videoPath TEXT NOT NULL,
          caption TEXT NOT NULL, comment TEXT NOT NULL, scheduledAt TEXT NOT NULL
        );
      `)
      raw
        .prepare('INSERT INTO import_channels (id, name, platform) VALUES (?, ?, ?)')
        .run('facebook:page-1', 'Legacy Page', 'facebook')
      raw.close()

      const queue = new ImportQueue(filePath)
      try {
        expect(queue.listConnections().map((c) => c.id)).toEqual(['legacy:default'])

        const result = await connectMetaAccount(queue, {
          connectionId: 'legacy:default',
          config: { appId: 'app-1', configId: 'cfg-1', graphVersion: 'v26.0' },
          authorize: async () => 'user-token-1',
          fetchImpl: createMetaFetch({
            'user-token-1': {
              id: 'user-1',
              name: 'Alice Nguyen',
              pages: [{ id: 'page-1', name: 'Legacy Page', accessToken: 'page-token-1' }]
            }
          })
        })

        expect(result.connection.id).toBe('meta:user-1')
        expect(result.reassignedChannelIds).toEqual(['facebook:page-1'])
        expect(queue.listConnections().map((c) => c.id)).toEqual(['meta:user-1'])
        expect(queue.channels().find((c) => c.id === 'facebook:page-1')?.connectionId).toBe(
          'meta:user-1'
        )
      } finally {
        queue.close()
      }
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('wires YouTube IPC handlers, encrypts defaultYoutubeClientSecret, routes reconnectConnection by provider, and validates save payloads', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'handle-tt-yt-ipc-'))
    const queue = new ImportQueue(':memory:')
    const fakeWindow = { webContents: { mainFrame: {} } }
    const onResumeScheduler = vi.fn()
    const invoke = async (name: string, input?: unknown): Promise<unknown> => {
      const handler = electronState.handlers.get(`import:${name}`)
      if (!handler) throw new Error(`Missing handler import:${name}`)
      return handler(
        { sender: fakeWindow.webContents, senderFrame: fakeWindow.webContents.mainFrame },
        input
      )
    }

    const originalFetch = globalThis.fetch
    const metaFetch = createMetaFetch({
      'meta-tok-1': {
        id: 'user-1',
        name: 'Alice Meta',
        pages: [
          {
            id: 'page-1',
            name: 'Alice Page',
            accessToken: 'page-tok-1',
            instagramAccountId: 'ig-1'
          },
          { id: 'page-2', name: 'Alice Second Page', accessToken: 'page-tok-2' }
        ]
      }
    })
    globalThis.fetch = async (input, init) => {
      const url = new URL(input.toString())
      if (url.origin === 'https://www.googleapis.com' && url.pathname === '/youtube/v3/channels') {
        const auth = new Headers(init?.headers).get('Authorization') ?? ''
        if (auth === 'Bearer yt-tok-1' || auth === 'Bearer yt-tok-2') {
          return Response.json({
            items: [{ id: 'UC_YT_1', snippet: { title: 'Ken YouTube' } }]
          })
        }
        if (auth === 'Bearer yt-custom-tok') {
          return Response.json({
            items: [{ id: 'UC_YT_CUSTOM', snippet: { title: 'Custom YT Channel' } }]
          })
        }
        return Response.json({ error: { message: 'Invalid token' } }, { status: 401 })
      }
      return metaFetch(input, init)
    }

    try {
      registerImport(
        queue,
        () => fakeWindow as never,
        false,
        () => undefined,
        onResumeScheduler,
        {
          readImport: (workbookPath, directory) =>
            readImport(workbookPath, directory, async () => null)
        }
      )

      // 1. updateAppSettings encrypts defaultYoutubeClientSecret and never returns plaintext secret
      const settingsWithSecret = (await invoke('updateAppSettings', {
        defaultYoutubeClientId: 'yt-default-client',
        defaultYoutubeClientSecret: 'yt-super-secret-value'
      })) as Record<string, unknown>
      expect(settingsWithSecret).toMatchObject({
        defaultYoutubeClientId: 'yt-default-client',
        hasDefaultYoutubeClientSecret: true
      })
      expect(JSON.stringify(settingsWithSecret)).not.toContain('yt-super-secret-value')
      expect(JSON.stringify(await invoke('appSettings'))).not.toContain('yt-super-secret-value')
      expect(queue.getAppSecret('defaultYoutubeClientSecret')).toEqual(
        Buffer.from('enc:yt-super-secret-value', 'utf8')
      )

      // 2. connectYoutubeAccount connects a YouTube channel using default or custom credentials
      electronState.authorizeYoutube.mockResolvedValueOnce({
        accessToken: 'yt-tok-1',
        refreshToken: 'yt-ref-1',
        expiresAt: '2026-12-20T00:00:00.000Z',
        grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
      })
      const ytConnected = (await invoke('connectYoutubeAccount')) as {
        connection: { id: string; provider: string; status: string }
        channels: Array<{ id: string; platform: string }>
      }
      expect(ytConnected.connection).toMatchObject({
        id: 'youtube:UC_YT_1',
        provider: 'youtube',
        status: 'active'
      })
      expect(ytConnected.channels[0]).toMatchObject({
        id: 'youtube:UC_YT_1',
        platform: 'youtube'
      })

      // Connect Meta account too so we can test provider-dispatched reconnect & cross-platform save
      electronState.authorize.mockResolvedValueOnce('meta-tok-1')
      await invoke('connectAccount', {
        appId: 'app-1',
        configId: 'cfg-1',
        graphVersion: 'v26.0'
      })

      // 3. setChannelYoutubeOptions validates YouTube channel and rejects non-YouTube channels
      const updatedYtChannel = (await invoke('setChannelYoutubeOptions', {
        channelId: 'youtube:UC_YT_1',
        options: { privacyStatus: 'unlisted', madeForKids: true }
      })) as { youtubePrivacy: string; youtubeMadeForKids: boolean }
      expect(updatedYtChannel).toMatchObject({
        youtubePrivacy: 'unlisted',
        youtubeMadeForKids: true
      })
      await expect(
        invoke('setChannelYoutubeOptions', {
          channelId: 'facebook:page-1',
          options: { privacyStatus: 'private', madeForKids: false }
        })
      ).rejects.toThrow(/YouTube/i)
      await expect(
        invoke('setChannelYoutubeOptions', {
          channelId: 'youtube:UC_YT_1',
          options: { privacyStatus: 'friends', madeForKids: false }
        })
      ).rejects.toThrow()

      // 4. reconnectConnection routes by provider ('youtube' vs 'meta') and calls onResumeScheduler on success
      await invoke('disconnectConnection', 'youtube:UC_YT_1')
      expect(queue.listAuditEvents({ category: 'auth', limit: 1 })[0].summary).toContain('YouTube')

      electronState.authorizeYoutube.mockRejectedValueOnce(new Error('OAuth cancelled'))
      await expect(invoke('reconnectConnection', 'youtube:UC_YT_1')).rejects.toThrow(
        'OAuth cancelled'
      )
      expect(onResumeScheduler).not.toHaveBeenCalled()

      electronState.authorizeYoutube.mockResolvedValueOnce({
        accessToken: 'yt-tok-2',
        refreshToken: 'yt-ref-2',
        expiresAt: '2026-12-21T00:00:00.000Z',
        grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
      })
      const ytReconnected = (await invoke('reconnectConnection', 'youtube:UC_YT_1')) as {
        connection: { id: string; provider: string; status: string }
      }
      expect(ytReconnected.connection).toMatchObject({
        id: 'youtube:UC_YT_1',
        provider: 'youtube',
        status: 'active'
      })
      expect(onResumeScheduler).toHaveBeenCalledTimes(1)

      electronState.authorize.mockResolvedValueOnce('meta-tok-1')
      const metaReconnected = (await invoke('reconnectConnection', 'meta:user-1')) as {
        connection: { id: string; provider: string; status: string }
      }
      expect(metaReconnected.connection).toMatchObject({
        id: 'meta:user-1',
        provider: 'meta',
        status: 'active'
      })
      expect(onResumeScheduler).toHaveBeenCalledTimes(2)

      // Clearing defaultYoutubeClientSecret removes secret cleanly
      const clearedSettings = (await invoke('updateAppSettings', {
        defaultYoutubeClientSecret: ''
      })) as { hasDefaultYoutubeClientSecret: boolean }
      expect(clearedSettings.hasDefaultYoutubeClientSecret).toBe(false)
      expect(queue.hasAppSecret('defaultYoutubeClientSecret')).toBe(false)

      // Custom config connectYoutubeAccount works even without defaultYoutubeClientSecret
      electronState.authorizeYoutube.mockResolvedValueOnce({
        accessToken: 'yt-custom-tok',
        refreshToken: 'yt-custom-ref',
        expiresAt: '2026-12-22T00:00:00.000Z',
        grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
      })
      const customYt = (await invoke('connectYoutubeAccount', {
        clientId: 'custom-yt-id',
        clientSecret: 'custom-yt-secret'
      })) as { connection: { id: string; appId: string; status: string } }
      expect(customYt.connection).toMatchObject({
        id: 'youtube:UC_YT_CUSTOM',
        appId: 'custom-yt-id',
        status: 'active'
      })
      expect(electronState.authorizeYoutube).toHaveBeenLastCalledWith({
        clientId: 'custom-yt-id',
        clientSecret: 'custom-yt-secret'
      })
      expect(queue.getAppSecret('youtubeClientSecret:youtube:UC_YT_CUSTOM')).toEqual(
        Buffer.from('enc:custom-yt-secret', 'utf8')
      )

      // 5. save enforces server-side per-platform validation & legacy derived-title warnings
      const videoFile = join(folder, 'clip.mp4')
      await writeFile(videoFile, Buffer.from('0000ftypisom'))

      const fiveColWb = new ExcelJS.Workbook()
      const fiveColSheet = fiveColWb.addWorksheet('Shorts')
      fiveColSheet.addRows([
        ['video_filename', 'title', 'description', 'tag', 'comment'],
        ['clip.mp4', '', 'Meta only description', 'tag1', 'FB comment'],
        ['clip.mp4', 'Valid YT Title', 'd'.repeat(2300), 'shorts, review', 'YT comment']
      ])
      const fiveColPath = join(folder, 'five-col.xlsx')
      await fiveColWb.xlsx.writeFile(fiveColPath)

      electronState.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [fiveColPath] })
        .mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
      const preview5 = (await invoke('preview')) as { id: string }

      // Empty title cannot be saved to YouTube
      await expect(
        invoke('save', {
          id: preview5.id,
          acceptWarnings: true,
          rows: [{ rowNumber: 2, channelIds: ['youtube:UC_YT_1'] }]
        })
      ).rejects.toThrow(/Tiêu đề YouTube/i)

      // >2,200-char description cannot be saved to Facebook
      await expect(
        invoke('save', {
          id: preview5.id,
          acceptWarnings: true,
          rows: [{ rowNumber: 3, channelIds: ['facebook:page-1'] }]
        })
      ).rejects.toThrow(/2\.200/)

      // Valid row-to-platform assignments succeed and store 4 fields
      const saved5Count = await invoke('save', {
        id: preview5.id,
        acceptWarnings: false,
        rows: [
          { rowNumber: 2, channelIds: ['facebook:page-1'] },
          { rowNumber: 3, channelIds: ['youtube:UC_YT_1'] }
        ]
      })
      expect(saved5Count).toBe(2)

      const fbSaved = queue.list().find((i) => i.channelId === 'facebook:page-1')!
      const ytSaved = queue.list().find((i) => i.channelId === 'youtube:UC_YT_1')!
      expect(ytSaved).toMatchObject({
        title: 'Valid YT Title',
        description: 'd'.repeat(2300),
        tags: ['shorts', 'review'],
        comment: 'YT comment'
      })

      // 6. updateScheduled supports 4 fields with platform-specific validation
      const ytEdited = (await invoke('updateScheduled', {
        id: ytSaved.id,
        title: 'Updated YT Title',
        description: 'd'.repeat(2600),
        tags: ['updated', 'yt'],
        comment: 'Updated YT comment'
      })) as { title: string; description: string; tags: string[]; comment: string }
      expect(ytEdited).toMatchObject({
        title: 'Updated YT Title',
        description: 'd'.repeat(2600),
        tags: ['updated', 'yt'],
        comment: 'Updated YT comment'
      })
      await expect(
        invoke('updateScheduled', {
          id: fbSaved.id,
          title: 'Too long for FB',
          description: 'd'.repeat(2201),
          tags: [],
          comment: ''
        })
      ).rejects.toThrow(/2\.200/)

      const fbTagOnlyEdited = (await invoke('updateScheduled', {
        id: fbSaved.id,
        tags: ['onlytag'],
        comment: 'Tag-only comment'
      })) as { tags: string[]; caption: string; comment: string }
      expect(fbTagOnlyEdited).toMatchObject({
        tags: ['onlytag'],
        caption: '#onlytag',
        comment: 'Tag-only comment'
      })

      // Multi-channel same-platform save check (>= 2 FB or >= 2 YT requires acceptWarnings: true)
      await writeFile(join(folder, 'clip-multi.mp4'), Buffer.from('0000ftypisom'))
      const samePlatformWb = new ExcelJS.Workbook()
      const samePlatformSheet = samePlatformWb.addWorksheet('Multi')
      samePlatformSheet.addRows([
        ['video_filename', 'title', 'description', 'tag', 'comment'],
        [
          'clip-multi.mp4',
          'Affiliate Short',
          'Xem link https://shop.example/desc',
          'deal',
          'Mua ngay https://shop.example/cmt'
        ]
      ])
      const samePlatformPath = join(folder, 'same-platform.xlsx')
      await samePlatformWb.xlsx.writeFile(samePlatformPath)

      electronState.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [samePlatformPath] })
        .mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
      const multiPreview = (await invoke('preview')) as { id: string }

      // >= 2 Facebook channels rejected when acceptWarnings: false
      await expect(
        invoke('save', {
          id: multiPreview.id,
          acceptWarnings: false,
          rows: [{ rowNumber: 2, channelIds: ['facebook:page-1', 'facebook:page-2'] }]
        })
      ).rejects.toThrow('Cần xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng.')

      // >= 2 YouTube channels rejected when acceptWarnings: false
      await expect(
        invoke('save', {
          id: multiPreview.id,
          acceptWarnings: false,
          rows: [{ rowNumber: 2, channelIds: ['youtube:UC_YT_1', 'youtube:UC_YT_CUSTOM'] }]
        })
      ).rejects.toThrow('Cần xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng.')

      // Affiliate URLs on 1 FB + 1 IG + 1 YT (no same-platform duplicate, no video/legacy warning) succeed with acceptWarnings: false
      expect(
        await invoke('save', {
          id: multiPreview.id,
          acceptWarnings: false,
          rows: [
            {
              rowNumber: 2,
              channelIds: ['facebook:page-1', 'instagram:ig-1', 'youtube:UC_YT_1']
            }
          ]
        })
      ).toBe(3)

      // >= 2 same-platform channels succeed once acceptWarnings: true
      electronState.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [samePlatformPath] })
        .mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
      const multiPreviewAccepted = (await invoke('preview')) as { id: string }
      expect(
        await invoke('save', {
          id: multiPreviewAccepted.id,
          acceptWarnings: true,
          rows: [
            {
              rowNumber: 2,
              channelIds: [
                'facebook:page-1',
                'facebook:page-2',
                'youtube:UC_YT_1',
                'youtube:UC_YT_CUSTOM'
              ]
            }
          ]
        })
      ).toBe(4)

      // Legacy 3-column workbook: Meta succeeds with acceptWarnings: false, YouTube requires acceptWarnings: true
      await writeFile(join(folder, 'clip-legacy.mp4'), Buffer.from('0000ftypisom'))
      const legacyWb = new ExcelJS.Workbook()
      const legacySheet = legacyWb.addWorksheet('Legacy')
      legacySheet.addRows([
        ['video_filename', 'caption', 'comment'],
        ['clip-legacy.mp4', 'Legacy derived title\nSecond line', 'Legacy comment']
      ])
      const legacyPath = join(folder, 'legacy.xlsx')
      await legacyWb.xlsx.writeFile(legacyPath)

      electronState.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [legacyPath] })
        .mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
      const legacyPreview = (await invoke('preview')) as { id: string }

      await expect(
        invoke('save', {
          id: legacyPreview.id,
          acceptWarnings: false,
          rows: [{ rowNumber: 2, channelIds: ['youtube:UC_YT_1'] }]
        })
      ).rejects.toThrow(/cảnh báo/i)

      expect(
        await invoke('save', {
          id: legacyPreview.id,
          acceptWarnings: false,
          rows: [{ rowNumber: 2, channelIds: ['facebook:page-1'] }]
        })
      ).toBe(1)

      electronState.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [legacyPath] })
        .mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
      const legacyPreview2 = (await invoke('preview')) as { id: string }
      expect(
        await invoke('save', {
          id: legacyPreview2.id,
          acceptWarnings: true,
          rows: [{ rowNumber: 2, channelIds: ['youtube:UC_YT_1'] }]
        })
      ).toBe(1)

      // Folder dialog auto-defaults to sibling videos/ when present, else workbook directory
      electronState.showOpenDialog.mockClear()
      electronState.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [legacyPath] })
        .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      await expect(invoke('preview')).resolves.toBeNull()
      expect(electronState.showOpenDialog).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        expect.objectContaining({ defaultPath: folder })
      )

      const siblingVideosDir = join(folder, 'videos')
      await mkdir(siblingVideosDir, { recursive: true })
      electronState.showOpenDialog.mockClear()
      electronState.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [legacyPath] })
        .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      await expect(invoke('preview')).resolves.toBeNull()
      expect(electronState.showOpenDialog).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        expect.objectContaining({ defaultPath: siblingVideosDir })
      )
    } finally {
      globalThis.fetch = originalFetch
      queue.close()
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('handles import:previewPath sibling videos auto-detection, populates existingByChannel, and enforces duplicate confirmation on import:save', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'handle-tt-dup-drop-'))
    const queue = new ImportQueue(':memory:')
    const fakeWindow = { webContents: { mainFrame: {} } }
    const invoke = async (name: string, input?: unknown): Promise<unknown> => {
      const handler = electronState.handlers.get(`import:${name}`)
      if (!handler) throw new Error(`Missing handler import:${name}`)
      return handler(
        { sender: fakeWindow.webContents, senderFrame: fakeWindow.webContents.mainFrame },
        input
      )
    }

    try {
      queue.saveChannels([
        { id: 'facebook:1', name: 'FB Page 1', platform: 'facebook' },
        { id: 'instagram:1', name: 'IG Account 1', platform: 'instagram' }
      ])
      registerImport(
        queue,
        () => fakeWindow as never,
        false,
        () => undefined,
        undefined,
        {
          readImport: (workbookPath, directory) =>
            readImport(workbookPath, directory, async () => null)
        }
      )

      // Seed existing queue item for clip-01.mp4 on facebook:1 (scheduled) and cancelled on instagram:1
      queue.add(
        'seed-dup',
        [
          {
            channelIds: ['facebook:1', 'instagram:1'],
            videoPath: join(folder, 'clip-01.mp4'),
            caption: 'Already queued',
            comment: ''
          }
        ],
        new Date('2026-12-16T00:00:00.000Z')
      )
      const igSeeded = queue.list().find((item) => item.channelId === 'instagram:1')!
      expect(queue.cancelScheduled(igSeeded.id)).toBe(true)

      const txtPath = join(folder, 'notes.txt')
      await writeFile(txtPath, 'not excel')
      await expect(invoke('previewPath', { filePath: txtPath })).rejects.toThrow(/\.xlsx/i)
      expect(electronState.showOpenDialog).not.toHaveBeenCalled()

      await expect(
        invoke('previewPath', { filePath: join(folder, 'missing.xlsx') })
      ).rejects.toThrow(/Không tìm thấy/i)
      expect(electronState.showOpenDialog).not.toHaveBeenCalled()

      const noVideosDir = join(folder, 'no-videos')
      await mkdir(noVideosDir, { recursive: true })
      const externalVideosDir = join(folder, 'external-videos')
      await mkdir(externalVideosDir, { recursive: true })
      await writeFile(join(externalVideosDir, 'clip-01.mp4'), Buffer.from('0000ftypisom'))
      await writeFile(join(externalVideosDir, 'clip-02.mp4'), Buffer.from('0000ftypisom'))

      const wbNoSibling = new ExcelJS.Workbook()
      wbNoSibling.addWorksheet('Shorts').addRows([
        ['video_filename', 'title', 'description', 'tag', 'comment'],
        ['Clip-01.mp4', 'Title 1', 'Desc 1', 'tag1', 'Cmt 1'],
        ['clip-02.mp4', 'Title 2', 'Desc 2', 'tag2', 'Cmt 2']
      ])
      const wbNoSiblingPath = join(noVideosDir, 'import.xlsx')
      await wbNoSibling.xlsx.writeFile(wbNoSiblingPath)

      // Without sibling videos/, previewPath opens exactly 1 folder picker dialog
      electronState.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
      await expect(
        invoke('previewPath', { filePath: wbNoSiblingPath, preferredChannelId: 'facebook:1' })
      ).resolves.toBeNull()
      expect(electronState.showOpenDialog).toHaveBeenCalledTimes(1)
      expect(electronState.showOpenDialog).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          defaultPath: noVideosDir,
          properties: ['openDirectory']
        })
      )

      electronState.showOpenDialog.mockClear()
      electronState.showOpenDialog.mockResolvedValueOnce({
        canceled: false,
        filePaths: [externalVideosDir]
      })
      const manualFolderPreview = (await invoke('previewPath', {
        filePath: wbNoSiblingPath,
        preferredChannelId: 'facebook:1'
      })) as {
        id: string
        rows: Array<{
          rowNumber: number
          filename: string
          existingByChannel?: Record<string, string>
        }>
      }
      expect(electronState.showOpenDialog).toHaveBeenCalledTimes(1)
      expect(manualFolderPreview.rows[0].existingByChannel).toEqual({ 'facebook:1': 'scheduled' })
      expect(manualFolderPreview.rows[1].existingByChannel).toBeUndefined()

      // With sibling videos/, previewPath opens zero dialogs
      const withVideosDir = join(folder, 'with-videos')
      const siblingVideos = join(withVideosDir, 'videos')
      await mkdir(siblingVideos, { recursive: true })
      await writeFile(join(siblingVideos, 'clip-01.mp4'), Buffer.from('0000ftypisom'))
      await writeFile(join(siblingVideos, 'clip-02.mp4'), Buffer.from('0000ftypisom'))
      const wbWithSiblingPath = join(withVideosDir, 'BATCH.XLSX')
      await wbNoSibling.xlsx.writeFile(wbWithSiblingPath)

      electronState.showOpenDialog.mockClear()
      const autoPreview = (await invoke('previewPath', {
        filePath: wbWithSiblingPath,
        preferredChannelId: 'facebook:1'
      })) as {
        id: string
        rows: Array<{
          rowNumber: number
          filename: string
          existingByChannel?: Record<string, string>
        }>
      }
      expect(electronState.showOpenDialog).not.toHaveBeenCalled()
      expect(autoPreview.rows[0].existingByChannel).toEqual({ 'facebook:1': 'scheduled' })
      expect(autoPreview.rows[1].existingByChannel).toBeUndefined()

      // import:preview also populates existingByChannel
      electronState.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [wbWithSiblingPath] })
        .mockResolvedValueOnce({ canceled: false, filePaths: [siblingVideos] })
      const dialogPreview = (await invoke('preview', 'facebook:1')) as {
        id: string
        rows: Array<{
          rowNumber: number
          existingByChannel?: Record<string, string>
        }>
      }
      expect(dialogPreview.rows[0].existingByChannel).toEqual({ 'facebook:1': 'scheduled' })
      expect(dialogPreview.rows[1].existingByChannel).toBeUndefined()

      // import:save rejects duplicate channel when acceptWarnings: false
      await expect(
        invoke('save', {
          id: dialogPreview.id,
          acceptWarnings: false,
          rows: [{ rowNumber: 2, channelIds: ['facebook:1'] }]
        })
      ).rejects.toThrow('Cần xác nhận đăng lại video đã có trên kênh.')

      // Non-duplicate channel (instagram:1 had only cancelled) succeeds with acceptWarnings: false
      await expect(
        invoke('save', {
          id: dialogPreview.id,
          acceptWarnings: false,
          rows: [
            { rowNumber: 2, channelIds: ['instagram:1'] },
            { rowNumber: 3, channelIds: ['facebook:1'] }
          ]
        })
      ).resolves.toBe(2)

      // Re-up on duplicate channel succeeds when acceptWarnings: true
      const reupPreview = (await invoke('previewPath', { filePath: wbWithSiblingPath })) as {
        id: string
      }
      await expect(
        invoke('save', {
          id: reupPreview.id,
          acceptWarnings: true,
          rows: [{ rowNumber: 2, channelIds: ['facebook:1'] }]
        })
      ).resolves.toBe(1)
    } finally {
      queue.close()
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('validates Zod schemas and routes import:cancelBulk, import:requeueReviewBulk, import:reorderChannelItem, and import:shuffleChannelQueue', async () => {
    const queue = new ImportQueue(':memory:')
    const fakeWindow = { webContents: { mainFrame: {} } }
    const invoke = async (name: string, input?: unknown): Promise<unknown> => {
      const handler = electronState.handlers.get(`import:${name}`)
      if (!handler) throw new Error(`Missing handler import:${name}`)
      return handler(
        { sender: fakeWindow.webContents, senderFrame: fakeWindow.webContents.mainFrame },
        input
      )
    }

    try {
      queue.saveChannels([
        { id: 'facebook:1', name: 'FB Page 1', platform: 'facebook' },
        { id: 'instagram:1', name: 'IG Account 1', platform: 'instagram' }
      ])
      registerImport(
        queue,
        () => fakeWindow as never,
        false,
        () => undefined
      )

      const baseNow = new Date('2026-12-16T00:00:00.000Z')
      queue.add(
        'ipc-bulk-seed',
        [
          { channelIds: ['facebook:1'], videoPath: 'a.mp4', caption: 'A', comment: '' },
          { channelIds: ['facebook:1'], videoPath: 'b.mp4', caption: 'B', comment: '' },
          { channelIds: ['facebook:1'], videoPath: 'c.mp4', caption: 'C', comment: '' },
          { channelIds: ['facebook:1'], videoPath: 'd.mp4', caption: 'D', comment: '' },
          { channelIds: ['facebook:1'], videoPath: 'e.mp4', caption: 'E', comment: '' }
        ],
        baseNow
      )
      const [itemA, itemB, itemC, itemD, itemE] = queue.list()

      // Zod validation rejections
      await expect(invoke('cancelBulk', [])).rejects.toThrow()
      await expect(invoke('cancelBulk', [0])).rejects.toThrow()
      await expect(invoke('cancelBulk', [-2])).rejects.toThrow()
      await expect(
        invoke(
          'cancelBulk',
          Array.from({ length: 501 }, (_, idx) => idx + 1)
        )
      ).rejects.toThrow()
      await expect(invoke('requeueReviewBulk', [])).rejects.toThrow()
      await expect(invoke('requeueReviewBulk', [1.5])).rejects.toThrow()
      await expect(invoke('reorderChannelItem', { id: 0, direction: 'up' })).rejects.toThrow()
      await expect(
        invoke('reorderChannelItem', { id: itemA.id, direction: 'left' })
      ).rejects.toThrow()
      await expect(invoke('shuffleChannelQueue', '')).rejects.toThrow()
      await expect(invoke('shuffleChannelQueue', '   ')).rejects.toThrow()
      await expect(invoke('shuffleChannelQueue', 'x'.repeat(129))).rejects.toThrow()

      // reorderChannelItem via IPC
      const reordered = (await invoke('reorderChannelItem', {
        id: itemB.id,
        direction: 'up'
      })) as Array<{ id: number; scheduledAt: string }>
      expect(reordered.find((i) => i.id === itemB.id)?.scheduledAt).toBe(itemA.scheduledAt)
      expect(reordered.find((i) => i.id === itemA.id)?.scheduledAt).toBe(itemB.scheduledAt)

      // shuffleChannelQueue via IPC
      const shuffledCount = await invoke('shuffleChannelQueue', 'facebook:1')
      expect(shuffledCount).toBe(5)

      // Make itemC review (remotePostId = null) and itemD publishing
      expect(queue.claim(itemC.id, 'scheduled')).toBe(true)
      queue.fail(itemC.id, 'publishing', 'Timeout')
      expect(queue.claim(itemD.id, 'scheduled')).toBe(true)

      const requeueResult = await invoke('requeueReviewBulk', [itemC.id, itemD.id])
      expect(requeueResult).toEqual({ requeuedIds: [itemC.id], skippedCount: 1 })
      expect(queue.list().find((i) => i.id === itemC.id)?.state).toBe('scheduled')

      const cancelResult = await invoke('cancelBulk', [itemD.id, itemE.id])
      expect(cancelResult).toEqual({ cancelledIds: [itemE.id], skippedCount: 1 })
      expect(queue.list().find((i) => i.id === itemE.id)?.state).toBe('cancelled')
      expect(queue.list().find((i) => i.id === itemD.id)?.state).toBe('publishing')
    } finally {
      queue.close()
    }
  })
})
