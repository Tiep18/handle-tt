import { expect, it } from 'vitest'
import { buildPageNotFoundMessage, parseSpikeConfig } from '../../../src/main/meta/spikeRunner'

it('rejects an incomplete live-spike configuration without echoing identifiers', () => {
  expect(() => parseSpikeConfig({ META_CONFIG_ID: 'do-not-echo' })).toThrow(
    'Missing or invalid Meta spike configuration'
  )
  try {
    parseSpikeConfig({ META_CONFIG_ID: 'do-not-echo' })
  } catch (error) {
    expect(String(error)).not.toContain('do-not-echo')
  }
})

it('parses a complete live-spike configuration', () => {
  expect(
    parseSpikeConfig({
      META_APP_ID: 'app-id',
      META_CONFIG_ID: 'config-id',
      META_GRAPH_VERSION: 'v26.0',
      META_TEST_VIDEO_PATH: 'D:\\videos\\test.mp4',
      META_TEST_PAGE_ID: 'page-1',
      META_TEST_CAPTION: 'Integration publication',
      META_TEST_COMMENT: 'Affiliate test: https://example.com/product'
    })
  ).toEqual({
    appId: 'app-id',
    configId: 'config-id',
    graphVersion: 'v26.0',
    videoPath: 'D:\\videos\\test.mp4',
    pageId: 'page-1',
    caption: 'Integration publication',
    comment: 'Affiliate test: https://example.com/product'
  })
})

it('explains that Business Portfolio discovery needs business_management', () => {
  expect(
    buildPageNotFoundMessage({
      metaUserId: 'user-1',
      metaUserName: 'Alice Nguyen',
      userAccessToken: 'secret-token',
      grantedPermissions: ['pages_show_list'],
      declinedPermissions: [],
      pages: []
    })
  ).toContain('business_management is required to discover Pages owned by a Business Portfolio')
})
