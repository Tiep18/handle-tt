import { stat } from 'node:fs/promises'
import { z } from 'zod'
import { FacebookAdapter } from './facebookAdapter'
import { GraphClient } from './graphClient'
import { InstagramAdapter } from './instagramAdapter'
import {
  MetaAuthService,
  type MetaAuthorizationRequest,
  type MetaConnection
} from './metaAuthService'

const spikeConfigSchema = z.object({
  META_APP_ID: z.string().trim().min(1),
  META_CONFIG_ID: z.string().trim().min(1),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/),
  META_TEST_VIDEO_PATH: z.string().trim().min(1),
  META_TEST_PAGE_ID: z.string().trim().min(1),
  META_TEST_CAPTION: z.string().min(1),
  META_TEST_COMMENT: z.string().min(1)
})

export interface SpikeConfig {
  appId: string
  configId: string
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
    configId: parsed.data.META_CONFIG_ID,
    graphVersion: parsed.data.META_GRAPH_VERSION,
    videoPath: parsed.data.META_TEST_VIDEO_PATH,
    pageId: parsed.data.META_TEST_PAGE_ID,
    caption: parsed.data.META_TEST_CAPTION,
    comment: parsed.data.META_TEST_COMMENT
  }
}

export function buildPageNotFoundMessage(connection: MetaConnection): string {
  const available = connection.pages.map(({ id, name }) => `${id} (${name})`).join(', ')
  const businessHint = connection.grantedPermissions.includes('business_management')
    ? ''
    : ' business_management is required to discover Pages owned by a Business Portfolio.'

  return (
    `Configured Page was not returned. Available Pages: ${available || 'none'}.` +
    businessHint +
    ` Granted permissions: ${connection.grantedPermissions.join(', ') || 'none'}. ` +
    `Declined permissions: ${connection.declinedPermissions.join(', ') || 'none'}`
  )
}

export async function runMetaSpike(
  config: SpikeConfig,
  authorize: (request: MetaAuthorizationRequest) => Promise<string>
): Promise<void> {
  const video = await stat(config.videoPath)
  if (!video.isFile()) throw new Error('Meta test video path is not a file')

  const authService = new MetaAuthService(
    {
      appId: config.appId,
      configId: config.configId,
      graphVersion: config.graphVersion
    },
    { authorize }
  )
  const connection = await authService.connect()
  const page = connection.pages.find(({ id }) => id === config.pageId)
  if (!page) {
    throw new Error(buildPageNotFoundMessage(connection))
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
  console.log(`Facebook Reel published: ${facebookPost.remotePostId}`)
  const facebookComment = await facebook.publishComment(facebookPost.remotePostId, config.comment)
  console.log(`Facebook comment published: ${facebookComment.remoteCommentId}`)
  const instagramPost = await instagram.publishReel({
    instagramAccountId: page.instagramAccountId,
    videoPath: config.videoPath,
    caption: config.caption
  })
  console.log(`Instagram Reel published: ${instagramPost.remotePostId}`)
  const instagramCommentClient = new GraphClient({
    graphVersion: config.graphVersion,
    accessToken: connection.userAccessToken
  })
  const instagramComment = await new InstagramAdapter(instagramCommentClient).publishComment(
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
