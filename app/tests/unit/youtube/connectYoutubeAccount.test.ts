import { describe, expect, it, vi } from 'vitest'
import { ImportQueue } from '../../../src/main/import/importQueue'
import { connectYoutubeAccount } from '../../../src/main/youtube/connectYoutubeAccount'

const encryptString = (raw: string): Buffer => Buffer.from(`enc:${raw}`, 'utf8')
const decryptString = (buf: Buffer): string => {
  const text = buf.toString('utf8')
  if (!text.startsWith('enc:')) throw new Error('Invalid cipher')
  return text.slice(4)
}

function createYoutubeChannelFetch(
  channelsByToken: Record<string, Array<{ id: string; title: string }>>
): typeof fetch {
  return async (input, init) => {
    const url = new URL(input.toString())
    if (url.origin === 'https://www.googleapis.com' && url.pathname === '/youtube/v3/channels') {
      const auth = new Headers(init?.headers).get('Authorization') ?? ''
      const token = auth.replace(/^Bearer\s+/i, '')
      const items = channelsByToken[token]
      if (!items) {
        return Response.json({ error: { message: 'Invalid credentials' } }, { status: 401 })
      }
      return Response.json({
        items: items.map((item) => ({
          id: item.id,
          snippet: { title: item.title }
        }))
      })
    }
    return Response.json({ error: { message: 'Unexpected URL' } }, { status: 404 })
  }
}

describe('connectYoutubeAccount', () => {
  it('connects a YouTube channel via channels.list?part=snippet&mine=true, saves platform_connections, channel_credentials, and youtubeClientSecret:<id> in app_secrets', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      const result = await connectYoutubeAccount(queue, {
        config: { clientId: 'yt-client-1', clientSecret: 'yt-secret-1' },
        canStore: () => true,
        encryptString,
        decryptString,
        authorize: async ({ clientId, clientSecret }) => {
          expect(clientId).toBe('yt-client-1')
          expect(clientSecret).toBe('yt-secret-1')
          return {
            accessToken: 'yt-access-1',
            refreshToken: 'yt-refresh-1',
            expiresAt: '2026-12-16T06:00:00.000Z',
            grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
          }
        },
        fetchImpl: createYoutubeChannelFetch({
          'yt-access-1': [{ id: 'UC_CHANNEL_1', title: 'Ken Shorts' }]
        })
      })

      expect(result.connection).toMatchObject({
        id: 'youtube:UC_CHANNEL_1',
        provider: 'youtube',
        externalAccountId: 'UC_CHANNEL_1',
        name: 'Ken Shorts',
        appId: 'yt-client-1',
        status: 'active'
      })
      expect(result.channels).toHaveLength(1)
      expect(result.channels[0]).toMatchObject({
        id: 'youtube:UC_CHANNEL_1',
        name: 'Ken Shorts',
        platform: 'youtube',
        connectionId: 'youtube:UC_CHANNEL_1'
      })

      const encryptedCreds = queue.credentials('youtube:UC_CHANNEL_1')
      expect(encryptedCreds).not.toBeNull()
      expect(JSON.parse(decryptString(encryptedCreds!))).toEqual({
        provider: 'youtube',
        clientId: 'yt-client-1',
        clientSecret: 'yt-secret-1',
        accessToken: 'yt-access-1',
        refreshToken: 'yt-refresh-1',
        expiresAt: '2026-12-16T06:00:00.000Z'
      })

      const storedSecret = queue.getAppSecret('youtubeClientSecret:youtube:UC_CHANNEL_1')
      expect(storedSecret).not.toBeNull()
      expect(decryptString(storedSecret!)).toBe('yt-secret-1')

      const audits = queue.listAuditEvents({ connectionId: 'youtube:UC_CHANNEL_1' })
      expect(audits).toHaveLength(1)
      expect(audits[0].category).toBe('auth')
      expect(JSON.stringify(audits)).not.toContain('yt-secret-1')
      expect(JSON.stringify(audits)).not.toContain('yt-access-1')
      expect(JSON.stringify(audits)).not.toContain('yt-refresh-1')
    } finally {
      queue.close()
    }
  })

  it('throws clear error when authenticated Google account has no YouTube channel (items: [])', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      await expect(
        connectYoutubeAccount(queue, {
          config: { clientId: 'yt-client-1', clientSecret: 'yt-secret-1' },
          canStore: () => true,
          encryptString,
          decryptString,
          authorize: async () => ({
            accessToken: 'yt-access-no-channel',
            refreshToken: 'yt-refresh-1',
            expiresAt: '2026-12-16T06:00:00.000Z',
            grantedScopes: ['https://www.googleapis.com/auth/youtube.readonly']
          }),
          fetchImpl: createYoutubeChannelFetch({
            'yt-access-no-channel': []
          })
        })
      ).rejects.toThrow(/kênh YouTube/i)

      expect(queue.listConnections()).toHaveLength(0)
    } finally {
      queue.close()
    }
  })

  it('reconnecting a disconnected custom-OAuth YouTube connection loads per-connection youtubeClientSecret:<id> without falling back to default secret', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      queue.updateAppSettings(
        {
          defaultYoutubeClientId: 'default-yt-client',
          defaultYoutubeClientSecret: 'default-yt-secret'
        },
        { canStore: () => true, encrypt: encryptString }
      )

      // Save custom-OAuth connection without channel_credentials (e.g. disconnected/cleared creds),
      // only per-connection app_secrets['youtubeClientSecret:<id>'] exists.
      queue.saveConnection({
        id: 'youtube:UC_CUSTOM',
        provider: 'youtube',
        externalAccountId: 'UC_CUSTOM',
        name: 'Custom Channel',
        appId: 'custom-yt-client',
        configId: '',
        graphVersion: 'v3',
        grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
        declinedScopes: [],
        channels: [{ id: 'youtube:UC_CUSTOM', name: 'Custom Channel', platform: 'youtube' }]
      })
      queue.setAppSecret('youtubeClientSecret:youtube:UC_CUSTOM', encryptString('custom-yt-secret'))
      queue.setConnectionStatus('youtube:UC_CUSTOM', 'disconnected', 'Token revoked')

      let authorizedWith: { clientId: string; clientSecret: string } | null = null
      const result = await connectYoutubeAccount(queue, {
        connectionId: 'youtube:UC_CUSTOM',
        canStore: () => true,
        encryptString,
        decryptString,
        authorize: async (opts) => {
          authorizedWith = opts
          return {
            accessToken: 'yt-access-reconnected',
            refreshToken: 'yt-refresh-reconnected',
            expiresAt: '2026-12-16T07:00:00.000Z',
            grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
          }
        },
        fetchImpl: createYoutubeChannelFetch({
          'yt-access-reconnected': [{ id: 'UC_CUSTOM', title: 'Custom Channel Renamed' }]
        })
      })

      expect(authorizedWith).toEqual({
        clientId: 'custom-yt-client',
        clientSecret: 'custom-yt-secret'
      })
      expect(result.connection.status).toBe('active')
      expect(result.connection.name).toBe('Custom Channel Renamed')
    } finally {
      queue.close()
    }
  })

  it('rejects reconnect when user signs into a different YouTube channel and refuses fallback if custom client secret is missing while default appId differs', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      queue.updateAppSettings(
        {
          defaultYoutubeClientId: 'default-yt-client',
          defaultYoutubeClientSecret: 'default-yt-secret'
        },
        { canStore: () => true, encrypt: encryptString }
      )

      // Custom OAuth connection without channel_credentials or youtubeClientSecret:<id>
      queue.saveConnection({
        id: 'youtube:UC_CUSTOM_MISSING',
        provider: 'youtube',
        externalAccountId: 'UC_CUSTOM_MISSING',
        name: 'Missing Secret Channel',
        appId: 'custom-yt-client',
        configId: '',
        graphVersion: 'v3',
        grantedScopes: [],
        declinedScopes: [],
        channels: [
          { id: 'youtube:UC_CUSTOM_MISSING', name: 'Missing Secret Channel', platform: 'youtube' }
        ]
      })

      await expect(
        connectYoutubeAccount(queue, {
          connectionId: 'youtube:UC_CUSTOM_MISSING',
          canStore: () => true,
          encryptString,
          decryptString,
          authorize: async () => {
            throw new Error('Should not invoke authorize when custom clientSecret is missing')
          }
        })
      ).rejects.toThrow(/Client Secret/i)

      // Now test channel mismatch when secret IS present
      queue.setAppSecret(
        'youtubeClientSecret:youtube:UC_CUSTOM_MISSING',
        encryptString('custom-yt-secret')
      )

      await expect(
        connectYoutubeAccount(queue, {
          connectionId: 'youtube:UC_CUSTOM_MISSING',
          canStore: () => true,
          encryptString,
          decryptString,
          authorize: async () => ({
            accessToken: 'yt-access-wrong-channel',
            refreshToken: 'yt-refresh-wrong',
            expiresAt: '2026-12-16T07:00:00.000Z',
            grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
          }),
          fetchImpl: createYoutubeChannelFetch({
            'yt-access-wrong-channel': [{ id: 'UC_OTHER_CHANNEL', title: 'Wrong Channel' }]
          })
        })
      ).rejects.toThrow(/Wrong Channel/)
    } finally {
      queue.close()
    }
  })

  it('preserves existing refreshToken if Google omits refresh_token on re-consent and records redacted auth/schedule audit logs', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      await connectYoutubeAccount(queue, {
        config: { clientId: 'yt-client-1', clientSecret: 'yt-secret-1' },
        canStore: () => true,
        encryptString,
        decryptString,
        authorize: async () => ({
          accessToken: 'yt-access-initial',
          refreshToken: 'yt-refresh-original',
          expiresAt: '2026-12-16T06:00:00.000Z',
          grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
        }),
        fetchImpl: createYoutubeChannelFetch({
          'yt-access-initial': [{ id: 'UC_REAUTH', title: 'Reauth Channel' }]
        })
      })

      // Mark disconnected and add a past-due scheduled item so reconnect reschedules it
      queue.setConnectionStatus('youtube:UC_REAUTH', 'disconnected', 'Expired')
      const pastNow = new Date(Date.now() - 48 * 60 * 60 * 1000)
      queue.setChannelSchedule(
        'youtube:UC_REAUTH',
        {
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          times: ['09:00', '18:00'],
          paused: false
        },
        pastNow
      )
      queue.add(
        'batch-missed-yt',
        [
          {
            videoPath: 'C:\\videos\\missed.mp4',
            title: 'Missed Short',
            description: 'Desc',
            tags: ['short'],
            comment: 'First comment',
            channelIds: ['youtube:UC_REAUTH']
          }
        ],
        pastNow
      )
      const beforeItems = queue.list()
      expect(beforeItems).toHaveLength(1)
      expect(new Date(beforeItems[0].scheduledAt).getTime()).toBeLessThan(Date.now())

      const reconnected = await connectYoutubeAccount(queue, {
        connectionId: 'youtube:UC_REAUTH',
        canStore: () => true,
        encryptString,
        decryptString,
        authorize: async () => ({
          accessToken: 'yt-access-reauth-2',
          refreshToken: null,
          expiresAt: '2026-12-16T08:00:00.000Z',
          grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
        }),
        fetchImpl: createYoutubeChannelFetch({
          'yt-access-reauth-2': [{ id: 'UC_REAUTH', title: 'Reauth Channel' }]
        })
      })

      expect(reconnected.connection.status).toBe('active')

      const updatedCreds = JSON.parse(decryptString(queue.credentials('youtube:UC_REAUTH')!))
      expect(updatedCreds).toEqual({
        provider: 'youtube',
        clientId: 'yt-client-1',
        clientSecret: 'yt-secret-1',
        accessToken: 'yt-access-reauth-2',
        refreshToken: 'yt-refresh-original',
        expiresAt: '2026-12-16T08:00:00.000Z'
      })

      const afterItems = queue.list()
      expect(afterItems[0].scheduledAt).not.toBe(beforeItems[0].scheduledAt)
      expect(new Date(afterItems[0].scheduledAt).getTime()).toBeGreaterThan(Date.now())

      const audits = queue.listAuditEvents({ connectionId: 'youtube:UC_REAUTH' })
      expect(audits.some((event) => event.category === 'auth')).toBe(true)
      expect(audits.some((event) => event.category === 'schedule')).toBe(true)
      const serializedAudits = JSON.stringify(audits)
      expect(serializedAudits).not.toContain('yt-secret-1')
      expect(serializedAudits).not.toContain('yt-access-initial')
      expect(serializedAudits).not.toContain('yt-access-reauth-2')
      expect(serializedAudits).not.toContain('yt-refresh-original')
    } finally {
      queue.close()
    }
  })

  it('falls back to defaultYoutubeClientSecret on reconnect only when connection appId matches defaultYoutubeClientId', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      queue.updateAppSettings(
        {
          defaultYoutubeClientId: 'default-yt-client',
          defaultYoutubeClientSecret: 'default-yt-secret'
        },
        { canStore: () => true, encrypt: encryptString }
      )
      queue.saveConnection({
        id: 'youtube:UC_DEFAULT',
        provider: 'youtube',
        externalAccountId: 'UC_DEFAULT',
        name: 'Default Channel',
        appId: 'default-yt-client',
        configId: '',
        graphVersion: 'v3',
        grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
        declinedScopes: [],
        channels: [{ id: 'youtube:UC_DEFAULT', name: 'Default Channel', platform: 'youtube' }]
      })
      queue.setConnectionStatus('youtube:UC_DEFAULT', 'disconnected', 'Token expired')

      let seenOpts: { clientId: string; clientSecret: string } | null = null
      const result = await connectYoutubeAccount(queue, {
        connectionId: 'youtube:UC_DEFAULT',
        canStore: () => true,
        encryptString,
        decryptString,
        authorize: async (opts) => {
          seenOpts = opts
          return {
            accessToken: 'yt-access-default',
            refreshToken: 'yt-refresh-default',
            expiresAt: '2026-12-16T08:00:00.000Z',
            grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
          }
        },
        fetchImpl: createYoutubeChannelFetch({
          'yt-access-default': [{ id: 'UC_DEFAULT', title: 'Default Channel' }]
        })
      })

      expect(seenOpts).toEqual({
        clientId: 'default-yt-client',
        clientSecret: 'default-yt-secret'
      })
      expect(result.connection.status).toBe('active')
    } finally {
      queue.close()
    }
  })

  it('reconnects after disconnectConnection deletes channel_credentials by loading youtubeClientSecret:<id>', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      queue.updateAppSettings(
        {
          defaultYoutubeClientId: 'default-yt-client',
          defaultYoutubeClientSecret: 'default-yt-secret'
        },
        { canStore: () => true, encrypt: encryptString }
      )

      await connectYoutubeAccount(queue, {
        config: { clientId: 'custom-client-2', clientSecret: 'custom-secret-2' },
        canStore: () => true,
        encryptString,
        decryptString,
        authorize: async () => ({
          accessToken: 'yt-access-1',
          refreshToken: 'yt-refresh-1',
          expiresAt: '2026-12-16T06:00:00.000Z',
          grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
        }),
        fetchImpl: createYoutubeChannelFetch({
          'yt-access-1': [{ id: 'UC_DISC', title: 'Disconnected Channel' }]
        })
      })

      queue.disconnectConnection('youtube:UC_DISC')
      expect(queue.credentials('youtube:UC_DISC')).toBeNull()

      let seenOpts: { clientId: string; clientSecret: string } | null = null
      const reconnected = await connectYoutubeAccount(queue, {
        connectionId: 'youtube:UC_DISC',
        canStore: () => true,
        encryptString,
        decryptString,
        authorize: async (opts) => {
          seenOpts = opts
          return {
            accessToken: 'yt-access-2',
            refreshToken: 'yt-refresh-2',
            expiresAt: '2026-12-16T09:00:00.000Z',
            grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
          }
        },
        fetchImpl: createYoutubeChannelFetch({
          'yt-access-2': [{ id: 'UC_DISC', title: 'Disconnected Channel' }]
        })
      })

      expect(seenOpts).toEqual({
        clientId: 'custom-client-2',
        clientSecret: 'custom-secret-2'
      })
      expect(reconnected.connection.status).toBe('active')
    } finally {
      queue.close()
    }
  })

  it('rejects reconnect when existing connection lacks an expected externalAccountId', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      queue.saveConnection({
        id: 'youtube:UC_NO_EXT',
        provider: 'youtube',
        externalAccountId: 'UC_NO_EXT',
        name: 'Corrupt Connection',
        appId: 'yt-client-1',
        configId: '',
        graphVersion: 'v3',
        grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
        declinedScopes: [],
        channels: [{ id: 'youtube:UC_NO_EXT', name: 'Corrupt Channel', platform: 'youtube' }]
      })
      queue.setAppSecret('youtubeClientSecret:youtube:UC_NO_EXT', encryptString('yt-secret-1'))

      const originalList = queue.listConnections.bind(queue)
      vi.spyOn(queue, 'listConnections').mockImplementation(() =>
        originalList().map((conn) =>
          conn.id === 'youtube:UC_NO_EXT'
            ? { ...conn, externalAccountId: '', metaUserId: '' }
            : conn
        )
      )

      await expect(
        connectYoutubeAccount(queue, {
          connectionId: 'youtube:UC_NO_EXT',
          canStore: () => true,
          encryptString,
          decryptString,
          authorize: async () => ({
            accessToken: 'yt-access-1',
            refreshToken: 'yt-refresh-1',
            expiresAt: '2026-12-16T09:00:00.000Z',
            grantedScopes: ['https://www.googleapis.com/auth/youtube.upload']
          }),
          fetchImpl: createYoutubeChannelFetch({
            'yt-access-1': [{ id: 'UC_ANY_CHANNEL', title: 'Any Channel' }]
          })
        })
      ).rejects.toThrow(/không khớp/i)
    } finally {
      queue.close()
    }
  })
})
