import { expect, it } from 'vitest'
import { parseSpikeConfig } from '../../../src/main/meta/spikeRunner'

it('rejects an incomplete live-spike configuration without echoing secrets', () => {
  expect(() => parseSpikeConfig({ META_APP_SECRET: 'do-not-echo' })).toThrow(
    'Missing or invalid Meta spike configuration'
  )
  try {
    parseSpikeConfig({ META_APP_SECRET: 'do-not-echo' })
  } catch (error) {
    expect(String(error)).not.toContain('do-not-echo')
  }
})

it('parses a complete live-spike configuration', () => {
  expect(
    parseSpikeConfig({
      META_APP_ID: 'app-id',
      META_APP_SECRET: 'app-secret',
      META_REDIRECT_URI: 'http://127.0.0.1:42813/oauth/callback',
      META_GRAPH_VERSION: 'v26.0',
      META_TEST_VIDEO_PATH: 'D:\\videos\\test.mp4',
      META_TEST_PAGE_ID: 'page-1',
      META_TEST_CAPTION: 'Integration publication',
      META_TEST_COMMENT: 'Affiliate test: https://example.com/product'
    })
  ).toEqual({
    appId: 'app-id',
    appSecret: 'app-secret',
    redirectUri: 'http://127.0.0.1:42813/oauth/callback',
    graphVersion: 'v26.0',
    videoPath: 'D:\\videos\\test.mp4',
    pageId: 'page-1',
    caption: 'Integration publication',
    comment: 'Affiliate test: https://example.com/product'
  })
})
