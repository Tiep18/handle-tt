import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { FacebookAdapter } from './facebookAdapter'
import { GraphClient } from './graphClient'
import { InstagramAdapter } from './instagramAdapter'
import { MetaAuthService } from './metaAuthService'

const spikeConfigSchema = z.object({
  META_APP_ID: z.string().trim().min(1),
  META_APP_SECRET: z.string().trim().min(1),
  META_REDIRECT_URI: z.url().refine((value) => new URL(value).hostname === '127.0.0.1'),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/),
  META_TEST_VIDEO_PATH: z.string().trim().min(1),
  META_TEST_PAGE_ID: z.string().trim().min(1),
  META_TEST_CAPTION: z.string().min(1),
  META_TEST_COMMENT: z.string().min(1)
})

export interface SpikeConfig {
  appId: string
  appSecret: string
  redirectUri: string
  graphVersion: string
  videoPath: string
  pageId: string
  caption: string
  comment: string
}

export function parseSpikeConfig(environment: NodeJS.ProcessEnv): SpikeConfig {
  const parsed = spikeConfigSchema.safeParse(environment)
  if (!parsed.success) throw new Error('Missing or invalid Meta spike configuration')

  return {
    appId: parsed.data.META_APP_ID,
    appSecret: parsed.data.META_APP_SECRET,
    redirectUri: parsed.data.META_REDIRECT_URI,
    graphVersion: parsed.data.META_GRAPH_VERSION,
    videoPath: parsed.data.META_TEST_VIDEO_PATH,
    pageId: parsed.data.META_TEST_PAGE_ID,
    caption: parsed.data.META_TEST_CAPTION,
    comment: parsed.data.META_TEST_COMMENT
  }
}

async function openExternal(url: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], (error) =>
      error ? reject(error) : resolve()
    )
  })
}

export async function runMetaSpike(config: SpikeConfig): Promise<void> {
  const video = await stat(config.videoPath)
  if (!video.isFile()) throw new Error('Meta test video path is not a file')

  const authService = new MetaAuthService(
    {
      appId: config.appId,
      appSecret: config.appSecret,
      redirectUri: config.redirectUri,
      graphVersion: config.graphVersion
    },
    { openExternal }
  )
  const connection = await authService.connect()
  const page = connection.pages.find(({ id }) => id === config.pageId)
  if (!page) {
    const available = connection.pages.map(({ id, name }) => `${id} (${name})`).join(', ')
    throw new Error(`Configured Page was not returned. Available Pages: ${available || 'none'}`)
  }
  if (!page.instagramAccountId) {
    throw new Error('Configured Page has no linked Instagram Professional account')
  }

  const client = new GraphClient({
    graphVersion: config.graphVersion,
    accessToken: page.accessToken
  })
  const facebook = new FacebookAdapter(client)
  const instagram = new InstagramAdapter(client)

  const facebookPost = await facebook.publishReel({
    pageId: page.id,
    videoPath: config.videoPath,
    caption: config.caption
  })
  const facebookComment = await facebook.publishComment(facebookPost.remotePostId, config.comment)
  const instagramPost = await instagram.publishReel({
    instagramAccountId: page.instagramAccountId,
    videoPath: config.videoPath,
    caption: config.caption
  })
  const instagramComment = await instagram.publishComment(
    instagramPost.remotePostId,
    config.comment
  )

  console.log(
    JSON.stringify(
      {
        facebookPostId: facebookPost.remotePostId,
        facebookCommentId: facebookComment.remoteCommentId,
        instagramPostId: instagramPost.remotePostId,
        instagramCommentId: instagramComment.remoteCommentId
      },
      null,
      2
    )
  )
}

async function main(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env')
  await runMetaSpike(parseSpikeConfig(process.env))
}

const entryPoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (import.meta.url === entryPoint) {
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Meta spike failed')
    process.exitCode = 1
  })
}
