import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronState = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => unknown>(),
  authorize:
    vi.fn<(request: { url: URL; redirectUri: string; expectedState: string }) => Promise<string>>(),
  encryptionAvailable: true
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings: () => undefined
  },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] })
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

import { ImportQueue } from '../../../src/main/import/importQueue'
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
})
