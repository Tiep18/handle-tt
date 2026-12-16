import './testSetup'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AuditEvent,
  Channel,
  ChannelSchedule,
  MetaConnectionSummary,
  QueueItem
} from '../../../src/shared/importTypes'
import { QueuePage, type QueuePageProps } from '../../../src/renderer/src/pages/QueuePage'
import { handleTtTheme } from '../../../src/renderer/src/styles/theme'

function makeConnections(): MetaConnectionSummary[] {
  return [
    {
      id: 'meta:u1',
      metaUserId: 'u1',
      name: 'Tài khoản Alpha',
      appId: 'app-1',
      configId: 'cfg-1',
      graphVersion: 'v26.0',
      status: 'active',
      lastError: null,
      grantedScopes: ['pages_show_list', 'pages_manage_posts'],
      declinedScopes: [],
      connectedAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z'
    },
    {
      id: 'meta:u2',
      metaUserId: 'u2',
      name: 'Tài khoản Beta',
      appId: 'app-2',
      configId: 'cfg-2',
      graphVersion: 'v26.0',
      status: 'reconnect_required',
      lastError: 'Phiên đăng nhập hết hạn (#190)',
      grantedScopes: ['pages_show_list'],
      declinedScopes: [],
      connectedAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z'
    },
    {
      id: 'youtube:yt1',
      provider: 'youtube',
      externalAccountId: 'yt1',
      name: 'Google Shorts Gamma',
      appId: '',
      configId: '',
      graphVersion: 'v3',
      status: 'active',
      lastError: null,
      grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
      declinedScopes: [],
      connectedAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z'
    }
  ]
}

function makeChannels(): Channel[] {
  return [
    {
      id: 'facebook:p1',
      name: 'Page Hoa Alpha',
      platform: 'facebook',
      connectionId: 'meta:u1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null
    },
    {
      id: 'instagram:ig1',
      name: 'IG Hoa Alpha',
      platform: 'instagram',
      connectionId: 'meta:u1',
      enabled: true,
      linkedPageId: 'p1',
      lastImportDir: null
    },
    {
      id: 'facebook:p2',
      name: 'Page Gia Dụng Beta',
      platform: 'facebook',
      connectionId: 'meta:u2',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null
    },
    {
      id: 'youtube:UC123',
      name: 'Kênh Shorts Gamma',
      platform: 'youtube',
      connectionId: 'youtube:yt1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null,
      youtubePrivacy: 'unlisted',
      youtubeMadeForKids: false
    },
    {
      id: 'facebook:p_off',
      name: 'Page Đã Tắt',
      platform: 'facebook',
      connectionId: 'meta:u1',
      enabled: false,
      linkedPageId: null,
      lastImportDir: null
    }
  ]
}

function makeSchedules(): Record<string, ChannelSchedule> {
  return {
    'facebook:p1': {
      weekdays: [1, 2, 3, 4, 5],
      times: ['09:00', '12:00'],
      paused: false,
      excludedDates: ['2026-12-25'],
      pausedRanges: []
    },
    'instagram:ig1': {
      weekdays: [1, 3, 5],
      times: ['19:00'],
      paused: true,
      excludedDates: [],
      pausedRanges: []
    },
    'facebook:p2': {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      times: ['09:00'],
      paused: false,
      excludedDates: [],
      pausedRanges: []
    },
    'youtube:UC123': {
      weekdays: [1, 3, 5],
      times: ['18:00'],
      paused: false,
      excludedDates: [],
      pausedRanges: []
    }
  }
}

function makeQueue(): QueueItem[] {
  return [
    {
      id: 101,
      channelId: 'facebook:p1',
      videoPath: 'C:/videos/alpha-1.mp4',
      title: 'Tiêu đề gốc 101',
      description: 'Mô tả gốc 101',
      tags: ['hoatuoi', 'deal'],
      caption: 'Tiêu đề gốc 101\n\nMô tả gốc 101\n\n#hoatuoi #deal',
      comment: 'Comment gốc 101',
      scheduledAt: '2026-12-16T02:00:00.000Z',
      locked: false,
      state: 'scheduled',
      remotePostId: null,
      remoteCommentId: null,
      error: null,
      retryCount: 0,
      nextRetryAt: null,
      retryStage: null
    },
    {
      id: 102,
      channelId: 'facebook:p1',
      videoPath: 'C:/videos/alpha-locked.mp4',
      title: '',
      description: '',
      tags: [],
      caption: 'Caption đặt tay 102',
      comment: '',
      scheduledAt: '2026-12-17T05:30:00.000Z',
      locked: true,
      state: 'scheduled',
      remotePostId: null,
      remoteCommentId: null,
      error: null,
      retryCount: 0,
      nextRetryAt: null,
      retryStage: null
    },
    {
      id: 103,
      channelId: 'facebook:p2',
      videoPath: 'C:/videos/beta-retry.mp4',
      title: '',
      description: '',
      tags: [],
      caption: 'Caption thử lại 103',
      comment: '',
      scheduledAt: '2026-12-18T02:00:00.000Z',
      locked: false,
      state: 'retry_wait',
      remotePostId: null,
      remoteCommentId: null,
      error: 'HTTP 503',
      retryCount: 1,
      nextRetryAt: '2026-12-15T11:05:00.000Z',
      retryStage: 'publish'
    },
    {
      id: 104,
      channelId: 'facebook:p1',
      videoPath: 'C:/videos/alpha-review.mp4',
      title: '',
      description: '',
      tags: [],
      caption: 'Bài lỗi cần kiểm tra 104',
      comment: '',
      scheduledAt: '2026-12-15T02:00:00.000Z',
      locked: false,
      state: 'review',
      remotePostId: null,
      remoteCommentId: null,
      error: 'Lỗi tải video tạm thời',
      retryCount: 3,
      nextRetryAt: null,
      retryStage: null
    }
  ]
}

function makeAuditEvents(): AuditEvent[] {
  return [
    {
      id: 1,
      createdAt: '2026-12-15T02:01:00.000Z',
      level: 'warning',
      category: 'publish',
      connectionId: 'meta:u1',
      channelId: 'facebook:p1',
      queueItemId: 104,
      summary: 'Chuyển sang cần kiểm tra sau 3 lần thử lại',
      detail: 'Lỗi tải video tạm thời'
    }
  ]
}

function renderQueuePage(overrides: Partial<QueuePageProps> = {}): {
  props: QueuePageProps
} {
  const props: QueuePageProps = {
    connections: makeConnections(),
    channels: makeChannels(),
    queue: makeQueue(),
    channelSchedules: makeSchedules(),
    auditEvents: makeAuditEvents(),
    schedulerEnabled: true,
    onImportForChannel: vi.fn(),
    onSaveChannelSchedule: vi.fn().mockResolvedValue(undefined),
    onSaveYoutubeOptions: vi.fn().mockResolvedValue(undefined),
    onApplyScheduleBulk: vi.fn().mockResolvedValue(undefined),
    onUpdateScheduled: vi.fn().mockResolvedValue(undefined),
    onMoveScheduled: vi.fn().mockResolvedValue(undefined),
    onUnlockScheduled: vi.fn().mockResolvedValue(undefined),
    onCancelScheduled: vi.fn().mockResolvedValue(undefined),
    onRetryComment: vi.fn().mockResolvedValue(undefined),
    onResumeInstagram: vi.fn().mockResolvedValue('Đã kiểm tra'),
    onRequeueReview: vi.fn().mockResolvedValue(undefined),
    onCancelBulk: vi.fn().mockResolvedValue({ cancelledIds: [], skippedCount: 0 }),
    onRequeueReviewBulk: vi.fn().mockResolvedValue({ requeuedIds: [], skippedCount: 0 }),
    onReorderItem: vi.fn().mockResolvedValue(undefined),
    onShuffleChannel: vi.fn().mockResolvedValue(0),
    ...overrides
  }

  render(
    <ConfigProvider theme={handleTtTheme}>
      <QueuePage {...props} />
    </ConfigProvider>
  )

  return { props }
}

describe('QueuePage, QueueItemDrawer, and ChannelScheduleDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('filters enabled channels grouped by Meta connection when typing in Channel Switcher search box', () => {
    renderQueuePage()

    const switcher = screen.getByLabelText('Danh sách kênh')
    expect(within(switcher).getByText('Tài khoản Alpha')).toBeInTheDocument()
    expect(within(switcher).getByText('Tài khoản Beta')).toBeInTheDocument()
    expect(within(switcher).getByText('Page Hoa Alpha')).toBeInTheDocument()
    expect(within(switcher).getByText('Page Gia Dụng Beta')).toBeInTheDocument()
    expect(within(switcher).queryByText('Page Đã Tắt')).not.toBeInTheDocument()

    const searchInput = screen.getByRole('textbox', { name: 'Tìm kiếm kênh' })
    fireEvent.change(searchInput, { target: { value: 'Gia Dụng' } })

    expect(within(switcher).getByText('Page Gia Dụng Beta')).toBeInTheDocument()
    expect(within(switcher).getByText('Tài khoản Beta')).toBeInTheDocument()
    expect(within(switcher).queryByText('Page Hoa Alpha')).not.toBeInTheDocument()
    expect(within(switcher).queryByText('Tài khoản Alpha')).not.toBeInTheDocument()
  })

  it('opens QueueItemDrawer on clicking a scheduled row and calls onUpdateScheduled when saving edited title, description, tags, and comment', async () => {
    const { props } = renderQueuePage()

    fireEvent.click(screen.getByText('alpha-1.mp4'))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('C:/videos/alpha-1.mp4')).toBeInTheDocument()

    const titleInput = within(dialog).getByRole('textbox', { name: 'Tiêu đề' })
    const descriptionInput = within(dialog).getByRole('textbox', { name: 'Mô tả' })
    const tagsInput = within(dialog).getByRole('textbox', { name: 'Tag' })
    const commentInput = within(dialog).getByRole('textbox', { name: 'Bình luận đầu tiên' })

    fireEvent.change(titleInput, { target: { value: 'Tiêu đề đã sửa' } })
    fireEvent.change(descriptionInput, { target: { value: 'Mô tả đã sửa' } })
    fireEvent.change(tagsInput, { target: { value: 'shorts, viral' } })
    fireEvent.change(commentInput, { target: { value: 'https://shop.vn/moi' } })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nội dung' }))

    await waitFor(() => {
      expect(props.onUpdateScheduled).toHaveBeenCalledWith(101, {
        title: 'Tiêu đề đã sửa',
        description: 'Mô tả đã sửa',
        tags: ['shorts', 'viral'],
        comment: 'https://shop.vn/moi'
      })
    })
  })

  it('calls onUnlockScheduled when clicking Mở khóa về lịch tự động on a locked item', async () => {
    const { props } = renderQueuePage()

    fireEvent.click(screen.getByText('alpha-locked.mp4'))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('textbox', { name: 'Mô tả' })).toHaveValue(
      'Caption đặt tay 102'
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mở khóa về lịch tự động' }))

    await waitFor(() => {
      expect(props.onUnlockScheduled).toHaveBeenCalledWith(102)
    })
  })

  it('calls onRequeueReview when clicking Xếp lại lịch on a review item without remotePostId', async () => {
    const { props } = renderQueuePage()

    fireEvent.click(screen.getByRole('tab', { name: /Cần xử lý/i }))
    fireEvent.click(await screen.findByText('alpha-review.mp4'))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/chắc chắn Reel chưa xuất hiện trùng lặp/i)).toBeInTheDocument()
    expect(
      within(dialog).getByText('Chuyển sang cần kiểm tra sau 3 lần thử lại')
    ).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Xếp lại lịch' }))

    await waitFor(() => {
      expect(props.onRequeueReview).toHaveBeenCalledWith(104)
    })
  })

  it('opens ChannelScheduleDrawer for a selected channel and supports saving schedule and bulk apply', async () => {
    const { props } = renderQueuePage({ initialChannelId: 'facebook:p1' })

    fireEvent.click(screen.getByRole('button', { name: 'Lịch & Ngày nghỉ' }))

    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Khung giờ đăng' }), {
      target: { value: '08:00, 20:00' }
    })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu lịch kênh' }))
    await waitFor(() => {
      expect(props.onSaveChannelSchedule).toHaveBeenCalledWith('facebook:p1', {
        weekdays: [1, 2, 3, 4, 5],
        times: ['08:00', '20:00'],
        paused: false,
        excludedDates: ['2026-12-25'],
        pausedRanges: []
      })
    })

    const bulkSelect = within(dialog).getByRole('combobox', {
      name: 'Chọn kênh áp dụng hàng loạt'
    })
    fireEvent.mouseDown(bulkSelect)
    fireEvent.click(await screen.findByText('Facebook · Page Gia Dụng Beta'))

    fireEvent.click(within(dialog).getByRole('button', { name: 'Áp dụng hàng loạt' }))
    await waitFor(() => {
      expect(props.onApplyScheduleBulk).toHaveBeenCalledWith({
        settings: {
          weekdays: [1, 2, 3, 4, 5],
          times: ['08:00', '20:00'],
          paused: false,
          excludedDates: ['2026-12-25'],
          pausedRanges: []
        },
        channelIds: ['facebook:p2'],
        includePaused: false
      })
    })
  })

  it('supports quick filter chips, retry_wait status badge, and comment/instagram recovery actions', async () => {
    const queue = [
      ...makeQueue(),
      {
        id: 105,
        channelId: 'instagram:ig1',
        videoPath: 'C:/videos/ig-comment-fail.mp4',
        caption: 'IG Comment Fail',
        comment: 'https://shop.vn/ig',
        scheduledAt: '2026-12-15T05:00:00.000Z',
        locked: false,
        state: 'comment_failed' as const,
        remotePostId: 'ig-media-1',
        remoteCommentId: null,
        error: 'Comment failed',
        retryCount: 3,
        nextRetryAt: null,
        retryStage: null
      },
      {
        id: 106,
        channelId: 'instagram:ig1',
        videoPath: 'C:/videos/ig-review.mp4',
        caption: 'IG Container Review',
        comment: '',
        scheduledAt: '2026-12-15T06:00:00.000Z',
        locked: false,
        state: 'review' as const,
        remotePostId: null,
        remoteCommentId: null,
        error: 'Timeout tại https://rupload.facebook.com/ig-api-upload/v26.0/99887766',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      }
    ]
    const { props } = renderQueuePage({ queue })

    expect(screen.getByText(/Thử lại 1\/3 · /)).toBeInTheDocument()

    const switcher = screen.getByLabelText('Danh sách kênh')
    fireEvent.click(within(switcher).getByRole('button', { name: 'IG' }))
    expect(within(switcher).getByText('IG Hoa Alpha')).toBeInTheDocument()
    expect(within(switcher).queryByText('Page Hoa Alpha')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Cần xử lý/i }))
    fireEvent.click(await screen.findByText('ig-comment-fail.mp4'))
    let dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Thử lại bình luận' }))
    await waitFor(() => {
      expect(props.onRetryComment).toHaveBeenCalledWith(105)
    })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    fireEvent.click(await screen.findByText('ig-review.mp4'))
    dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kiểm tra phiên Instagram' }))
    await waitFor(() => {
      expect(props.onResumeInstagram).toHaveBeenCalledWith(106)
    })
  })

  it('supports manual reschedule and cancelling a scheduled item from QueueItemDrawer', async () => {
    const { props } = renderQueuePage()

    fireEvent.click(screen.getByText('alpha-1.mp4'))
    const dialog = await screen.findByRole('dialog')

    fireEvent.change(within(dialog).getByLabelText(/Dời giờ đăng/i), {
      target: { value: '2026-12-19T14:30' }
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu giờ mới' }))

    await waitFor(() => {
      expect(props.onMoveScheduled).toHaveBeenCalledWith(101, '2026-12-19T07:30:00.000Z')
    })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy bài' }))
    const popconfirmButtons = await screen.findAllByRole('button', { name: 'Hủy bài' })
    fireEvent.click(popconfirmButtons[popconfirmButtons.length - 1])

    await waitFor(() => {
      expect(props.onCancelScheduled).toHaveBeenCalledWith(101)
    })
  })

  it('resets unsaved edits and stale feedback when QueueItemDrawer is closed and reopened for the same item', async () => {
    renderQueuePage()

    fireEvent.click(screen.getByText('alpha-1.mp4'))
    let dialog = await screen.findByRole('dialog')

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tiêu đề' }), {
      target: { value: '   ' }
    })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Mô tả' }), {
      target: { value: '   ' }
    })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tag' }), {
      target: { value: '' }
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nội dung' }))
    expect(
      await within(dialog).findByText(
        'Caption sau khi ghép cho Facebook/Instagram cần có nội dung và tối đa 2.200 ký tự.'
      )
    ).toBeInTheDocument()

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tiêu đề' }), {
      target: { value: 'Tiêu đề nháp chưa lưu' }
    })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Mô tả' }), {
      target: { value: 'Mô tả nháp chưa lưu' }
    })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tag' }), {
      target: { value: 'nhap' }
    })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Bình luận đầu tiên' }), {
      target: { value: 'Comment nháp chưa lưu' }
    })
    fireEvent.change(within(dialog).getByLabelText(/Dời giờ đăng/i), {
      target: { value: '2026-12-20T18:45' }
    })

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0])
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('alpha-1.mp4'))
    dialog = await screen.findByRole('dialog')

    expect(within(dialog).getByRole('textbox', { name: 'Tiêu đề' })).toHaveValue('Tiêu đề gốc 101')
    expect(within(dialog).getByRole('textbox', { name: 'Mô tả' })).toHaveValue('Mô tả gốc 101')
    expect(within(dialog).getByRole('textbox', { name: 'Tag' })).toHaveValue('hoatuoi, deal')
    expect(within(dialog).getByRole('textbox', { name: 'Bình luận đầu tiên' })).toHaveValue(
      'Comment gốc 101'
    )
    expect(within(dialog).getByLabelText(/Dời giờ đăng/i)).toHaveValue('2026-12-16T09:00')
    expect(
      within(dialog).queryByText(
        'Caption sau khi ghép cho Facebook/Instagram cần có nội dung và tối đa 2.200 ký tự.'
      )
    ).not.toBeInTheDocument()
  })

  it('shows Meta verification guidance without Instagram recovery or requeue buttons when a review item already has remotePostId', async () => {
    const queue = [
      ...makeQueue(),
      {
        id: 107,
        channelId: 'instagram:ig1',
        videoPath: 'C:/videos/ig-already-created.mp4',
        caption: 'IG Review Has Remote ID',
        comment: '',
        scheduledAt: '2026-12-15T07:00:00.000Z',
        locked: false,
        state: 'review' as const,
        remotePostId: 'ig-media-777',
        remoteCommentId: null,
        error: 'Timeout sau khi tạo tại https://rupload.facebook.com/ig-api-upload/v26.0/99887766',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      }
    ]
    renderQueuePage({ queue })

    fireEvent.click(screen.getByRole('tab', { name: /Cần xử lý/i }))
    fireEvent.click(await screen.findByText('ig-already-created.mp4'))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Bài đã có ID trên Meta')).toBeInTheDocument()
    expect(
      within(dialog).getByText(/Reel đã được tạo trên Meta \(ig-media-777\)/i)
    ).toBeInTheDocument()
    expect(
      within(dialog).queryByRole('button', { name: 'Kiểm tra phiên Instagram' })
    ).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Xếp lại lịch' })).not.toBeInTheDocument()
  })

  it('resets unsaved edits, temporary inputs, bulk selection, and stale feedback when ChannelScheduleDrawer is closed and reopened for the same channel', async () => {
    renderQueuePage({ initialChannelId: 'facebook:p1' })

    fireEvent.click(screen.getByRole('button', { name: 'Lịch & Ngày nghỉ' }))
    let dialog = await screen.findByRole('dialog')

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Khung giờ đăng' }), {
      target: { value: 'invalid' }
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu lịch kênh' }))
    expect(
      await within(dialog).findByText(
        'Nhập từ 1 đến 24 khung giờ dạng HH:mm, cách nhau bằng dấu phẩy.'
      )
    ).toBeInTheDocument()

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Khung giờ đăng' }), {
      target: { value: '07:30' }
    })
    fireEvent.change(within(dialog).getByLabelText('Ngày nghỉ mới'), {
      target: { value: '2026-12-31' }
    })
    fireEvent.change(within(dialog).getByLabelText('Từ ngày'), {
      target: { value: '2027-01-01' }
    })
    fireEvent.change(within(dialog).getByLabelText('Đến ngày'), {
      target: { value: '2027-01-03' }
    })

    const bulkSelect = within(dialog).getByRole('combobox', {
      name: 'Chọn kênh áp dụng hàng loạt'
    })
    fireEvent.mouseDown(bulkSelect)
    fireEvent.click(await screen.findByText('Facebook · Page Gia Dụng Beta'))

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0])
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Lịch & Ngày nghỉ' }))
    dialog = await screen.findByRole('dialog')

    expect(within(dialog).getByRole('textbox', { name: 'Khung giờ đăng' })).toHaveValue(
      '09:00, 12:00'
    )
    expect(within(dialog).getByLabelText('Ngày nghỉ mới')).toHaveValue('')
    expect(within(dialog).getByLabelText('Từ ngày')).toHaveValue('')
    expect(within(dialog).getByLabelText('Đến ngày')).toHaveValue('')
    expect(
      within(dialog).queryByText('Nhập từ 1 đến 24 khung giờ dạng HH:mm, cách nhau bằng dấu phẩy.')
    ).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Áp dụng hàng loạt' })).toBeDisabled()
  })

  it('filters enabled channels by YT chip and displays title and description summary on YouTube queue rows', () => {
    const queue: QueueItem[] = [
      ...makeQueue(),
      {
        id: 201,
        channelId: 'youtube:UC123',
        videoPath: 'C:/videos/yt-short-1.mp4',
        title: 'Mẹo bếp nhanh',
        description: 'Hướng dẫn cắt hành không cay mắt',
        tags: ['shorts', 'meovat'],
        caption: 'Mẹo bếp nhanh\n\nHướng dẫn cắt hành không cay mắt\n\n#shorts #meovat',
        comment: 'Link sản phẩm ở mô tả',
        scheduledAt: '2026-12-19T11:00:00.000Z',
        locked: false,
        state: 'scheduled',
        remotePostId: null,
        remoteCommentId: null,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      }
    ]
    renderQueuePage({ queue })

    const switcher = screen.getByLabelText('Danh sách kênh')
    fireEvent.click(within(switcher).getByRole('button', { name: 'YT' }))

    expect(within(switcher).getByText('Kênh Shorts Gamma')).toBeInTheDocument()
    expect(within(switcher).queryByText('Page Hoa Alpha')).not.toBeInTheDocument()
    expect(within(switcher).queryByText('IG Hoa Alpha')).not.toBeInTheDocument()

    expect(screen.getByText('Mẹo bếp nhanh')).toBeInTheDocument()
    expect(screen.getByText('Hướng dẫn cắt hành không cay mắt')).toBeInTheDocument()
  })

  it('QueueItemDrawer edits title, description, tags, comment, shows live Meta preview for FB/IG, and validates 100-char title for YouTube', async () => {
    const queue: QueueItem[] = [
      ...makeQueue(),
      {
        id: 202,
        channelId: 'youtube:UC123',
        videoPath: 'C:/videos/yt-short-2.mp4',
        title: 'Short YT ban đầu',
        description: 'Mô tả YT ban đầu',
        tags: ['shorts', 'tinhte'],
        caption: 'Short YT ban đầu\n\nMô tả YT ban đầu\n\n#shorts #tinhte',
        comment: 'Comment YT',
        scheduledAt: '2026-12-19T11:00:00.000Z',
        locked: false,
        state: 'scheduled',
        remotePostId: null,
        remoteCommentId: null,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      }
    ]
    const { props } = renderQueuePage({ queue })

    fireEvent.click(screen.getByText('alpha-1.mp4'))
    let dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/\/ 2\.200/)).toBeInTheDocument()
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tag' }), {
      target: { value: 'hoatuoi, #tet2027' }
    })
    expect(within(dialog).getByText(/#tet2027/)).toBeInTheDocument()

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0])
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('yt-short-2.mp4'))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/\/ 100/)).toBeInTheDocument()
    expect(within(dialog).getByText(/\/ 500/)).toBeInTheDocument()
    expect(within(dialog).getByText(/\/ 5\.000/)).toBeInTheDocument()

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tiêu đề' }), {
      target: { value: 'a'.repeat(101) }
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nội dung' }))
    expect(
      await within(dialog).findByText('Tiêu đề YouTube Shorts cần từ 1 đến 100 ký tự.')
    ).toBeInTheDocument()
    expect(props.onUpdateScheduled).not.toHaveBeenCalled()

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tiêu đề' }), {
      target: { value: 'Tiêu đề YT hợp lệ' }
    })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Mô tả' }), {
      target: { value: 'Mô tả YT mới' }
    })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tag' }), {
      target: { value: 'shorts, review hay' }
    })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Bình luận đầu tiên' }), {
      target: { value: 'Ghim bình luận YT' }
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu nội dung' }))

    await waitFor(() => {
      expect(props.onUpdateScheduled).toHaveBeenCalledWith(202, {
        title: 'Tiêu đề YT hợp lệ',
        description: 'Mô tả YT mới',
        tags: ['shorts', 'review hay'],
        comment: 'Ghim bình luận YT'
      })
    })
  })

  it('QueueItemDrawer shows requeue button on YouTube review item without remotePostId and hides Instagram session resume button', async () => {
    const queue: QueueItem[] = [
      ...makeQueue(),
      {
        id: 203,
        channelId: 'youtube:UC123',
        videoPath: 'C:/videos/yt-review.mp4',
        title: 'Video YT lỗi',
        description: 'Đang chờ kiểm tra',
        tags: ['shorts'],
        caption: 'Video YT lỗi\n\nĐang chờ kiểm tra\n\n#shorts',
        comment: '',
        scheduledAt: '2026-12-15T08:00:00.000Z',
        locked: false,
        state: 'review',
        remotePostId: null,
        remoteCommentId: null,
        error: 'Upload timeout https://rupload.facebook.com/ig-api-upload/v26.0/112233',
        retryCount: 3,
        nextRetryAt: null,
        retryStage: null
      }
    ]
    const { props } = renderQueuePage({ queue })

    fireEvent.click(screen.getByRole('tab', { name: /Cần xử lý/i }))
    fireEvent.click(await screen.findByText('yt-review.mp4'))

    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).queryByRole('button', { name: 'Kiểm tra phiên Instagram' })
    ).not.toBeInTheDocument()
    const requeueButton = within(dialog).getByRole('button', { name: 'Xếp lại lịch' })
    expect(requeueButton).toBeInTheDocument()

    fireEvent.click(requeueButton)
    await waitFor(() => {
      expect(props.onRequeueReview).toHaveBeenCalledWith(203)
    })
  })

  it('ChannelScheduleDrawer shows YouTube privacy and madeForKids controls only for YouTube channels, calls onSaveYoutubeOptions, and resets unsaved YouTube edits on close', async () => {
    const { props } = renderQueuePage({ initialChannelId: 'facebook:p1' })

    fireEvent.click(screen.getByRole('button', { name: 'Lịch & Ngày nghỉ' }))
    let dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByText('Cài đặt đăng YouTube')).not.toBeInTheDocument()

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0])
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    const switcher = screen.getByLabelText('Danh sách kênh')
    fireEvent.click(within(switcher).getByText('Kênh Shorts Gamma'))

    fireEvent.click(screen.getByRole('button', { name: 'Lịch & Ngày nghỉ' }))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Cài đặt đăng YouTube')).toBeInTheDocument()

    const privacySelect = within(dialog).getByRole('combobox', {
      name: 'Quyền riêng tư mặc định'
    })
    fireEvent.mouseDown(privacySelect)
    fireEvent.click(await screen.findByText('Riêng tư'))

    const kidsSwitch = within(dialog).getByRole('switch', { name: 'Nội dung dành cho trẻ em' })
    fireEvent.click(kidsSwitch)
    expect(kidsSwitch).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0])
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Lịch & Ngày nghỉ' }))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Không công khai')).toBeInTheDocument()
    expect(
      within(dialog).getByRole('switch', { name: 'Nội dung dành cho trẻ em' })
    ).toHaveAttribute('aria-checked', 'false')

    fireEvent.mouseDown(within(dialog).getByRole('combobox', { name: 'Quyền riêng tư mặc định' }))
    fireEvent.click(await screen.findByText('Công khai'))
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Nội dung dành cho trẻ em' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu cài đặt YouTube' }))

    await waitFor(() => {
      expect(props.onSaveYoutubeOptions).toHaveBeenCalledWith('youtube:UC123', {
        privacyStatus: 'public',
        madeForKids: true
      })
    })
  })

  it('uses fixed table layout with compact horizontal budget and ellipsis for long filenames', () => {
    const longFilename =
      '20261130_7713849187753790741_Me_man_cai_mau_vang_nay_qua_miellebloombead_beads.mp4'
    const queue: QueueItem[] = [
      {
        ...makeQueue()[0],
        id: 301,
        videoPath: `C:/videos/${longFilename}`,
        title: 'Tiêu đề rất dài để kiểm tra cắt gọn bằng dấu ba chấm trên bảng hàng đợi',
        description: 'Mô tả rất dài để kiểm tra không đẩy rộng bảng theo nội dung'
      }
    ]
    const { container } = render(
      <ConfigProvider theme={handleTtTheme}>
        <QueuePage
          connections={makeConnections()}
          channels={makeChannels()}
          queue={queue}
          channelSchedules={makeSchedules()}
          auditEvents={makeAuditEvents()}
          onImportForChannel={vi.fn()}
          onSaveChannelSchedule={vi.fn().mockResolvedValue(undefined)}
          onSaveYoutubeOptions={vi.fn().mockResolvedValue(undefined)}
          onApplyScheduleBulk={vi.fn().mockResolvedValue(undefined)}
          onUpdateScheduled={vi.fn().mockResolvedValue(undefined)}
          onMoveScheduled={vi.fn().mockResolvedValue(undefined)}
          onUnlockScheduled={vi.fn().mockResolvedValue(undefined)}
          onCancelScheduled={vi.fn().mockResolvedValue(undefined)}
          onRetryComment={vi.fn().mockResolvedValue(undefined)}
          onResumeInstagram={vi.fn().mockResolvedValue('Đã kiểm tra')}
          onRequeueReview={vi.fn().mockResolvedValue(undefined)}
        />
      </ConfigProvider>
    )

    const table = container.querySelector('.ant-table-content table') as HTMLElement | null
    expect(table).not.toBeNull()
    expect(table!.style.tableLayout).toBe('fixed')
    expect(table!.style.width).toBe('790px')
    expect(table!.style.minWidth).toBe('100%')

    const videoSpan = screen.getByText(longFilename)
    expect(videoSpan).toHaveClass('table-ellipsis-cell')
    expect(videoSpan).toHaveAttribute('title', longFilename)

    const switcher = screen.getByLabelText('Danh sách kênh')
    fireEvent.click(within(switcher).getByText('Page Hoa Alpha'))
    const singleChannelTable = container.querySelector(
      '.ant-table-content table'
    ) as HTMLElement | null
    expect(singleChannelTable!.style.width).toBe('680px')
  })

  it('supports bulk selection and cancel on Chờ đăng while disabling checkboxes for in-flight items and resetting on tab/channel switch', async () => {
    const queue: QueueItem[] = [
      ...makeQueue(),
      {
        id: 108,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-publishing.mp4',
        caption: 'Đang đăng 108',
        comment: '',
        scheduledAt: '2026-12-16T03:00:00.000Z',
        locked: false,
        state: 'publishing',
        remotePostId: null,
        remoteCommentId: null,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      },
      {
        id: 109,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-comment-pending.mp4',
        caption: 'Chờ bình luận 109',
        comment: '',
        scheduledAt: '2026-12-16T04:00:00.000Z',
        locked: false,
        state: 'comment_pending',
        remotePostId: 'fb-109',
        remoteCommentId: null,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      },
      {
        id: 110,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-commenting.mp4',
        caption: 'Đang bình luận 110',
        comment: '',
        scheduledAt: '2026-12-16T05:00:00.000Z',
        locked: false,
        state: 'commenting',
        remotePostId: 'fb-110',
        remoteCommentId: null,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      },
      {
        id: 111,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-completed.mp4',
        caption: 'Hoàn tất 111',
        comment: '',
        scheduledAt: '2026-12-14T02:00:00.000Z',
        locked: false,
        state: 'completed',
        remotePostId: 'fb-111',
        remoteCommentId: null,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      }
    ]
    const onCancelBulk = vi.fn().mockResolvedValue({ cancelledIds: [101, 103], skippedCount: 0 })
    const { props } = renderQueuePage({ queue, onCancelBulk })

    const rowFor = (filename: string): HTMLElement =>
      screen.getByText(filename).closest('tr') as HTMLElement
    const checkboxFor = (filename: string): HTMLInputElement =>
      rowFor(filename).querySelector('input[type="checkbox"]') as HTMLInputElement

    expect(checkboxFor('alpha-1.mp4')).toBeEnabled()
    expect(checkboxFor('alpha-locked.mp4')).toBeEnabled()
    expect(checkboxFor('beta-retry.mp4')).toBeEnabled()
    expect(checkboxFor('alpha-publishing.mp4')).toBeDisabled()
    expect(checkboxFor('alpha-comment-pending.mp4')).toBeDisabled()
    expect(checkboxFor('alpha-commenting.mp4')).toBeDisabled()

    fireEvent.click(checkboxFor('alpha-1.mp4'))
    fireEvent.click(checkboxFor('beta-retry.mp4'))
    expect(screen.getByText('Đã chọn 2 mục')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Bỏ chọn').closest('button') as HTMLElement)
    expect(screen.queryByText(/Đã chọn/)).not.toBeInTheDocument()

    fireEvent.click(checkboxFor('alpha-1.mp4'))
    fireEvent.click(checkboxFor('beta-retry.mp4'))
    expect(screen.getByText('Đã chọn 2 mục')).toBeInTheDocument()

    fireEvent.click(screen.getByText(/Hoàn tất \(/))
    expect(screen.queryByText(/Đã chọn/)).not.toBeInTheDocument()
    expect(rowFor('alpha-completed.mp4').querySelector('input[type="checkbox"]')).toBeNull()

    fireEvent.click(screen.getByText(/Chờ đăng \(/))
    expect(screen.queryByText(/Đã chọn/)).not.toBeInTheDocument()

    fireEvent.click(checkboxFor('alpha-1.mp4'))
    fireEvent.click(checkboxFor('beta-retry.mp4'))
    expect(screen.getByText('Đã chọn 2 mục')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Hủy đã chọn').closest('button') as HTMLElement)
    const confirmButton = (await screen.findByText('Xác nhận hủy')).closest('button') as HTMLElement
    fireEvent.click(confirmButton)

    await waitFor(() => {
      expect(props.onCancelBulk).toHaveBeenCalledWith([101, 103])
    })
    await waitFor(() => {
      expect(screen.queryByText(/Đã chọn/)).not.toBeInTheDocument()
    })
  })

  it('supports bulk requeue and cancel on Cần xử lý with remotePostId guidance', async () => {
    const queue: QueueItem[] = [
      ...makeQueue(),
      {
        id: 105,
        channelId: 'instagram:ig1',
        videoPath: 'C:/videos/ig-comment-fail.mp4',
        caption: 'IG Comment Fail',
        comment: 'https://shop.vn/ig',
        scheduledAt: '2026-12-15T05:00:00.000Z',
        locked: false,
        state: 'comment_failed',
        remotePostId: 'ig-media-1',
        remoteCommentId: null,
        error: 'Comment failed',
        retryCount: 3,
        nextRetryAt: null,
        retryStage: null
      },
      {
        id: 107,
        channelId: 'instagram:ig1',
        videoPath: 'C:/videos/ig-already-created.mp4',
        caption: 'IG Review Has Remote ID',
        comment: '',
        scheduledAt: '2026-12-15T07:00:00.000Z',
        locked: false,
        state: 'review',
        remotePostId: 'ig-media-777',
        remoteCommentId: null,
        error: 'Timeout sau khi tạo',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      }
    ]
    const onRequeueReviewBulk = vi.fn().mockResolvedValue({ requeuedIds: [104], skippedCount: 1 })
    const onCancelBulk = vi.fn().mockResolvedValue({ cancelledIds: [105], skippedCount: 0 })
    const { props } = renderQueuePage({ queue, onRequeueReviewBulk, onCancelBulk })

    fireEvent.click(screen.getByText(/Cần xử lý \(/))

    const checkboxFor = (filename: string): HTMLInputElement =>
      (screen.getByText(filename).closest('tr') as HTMLElement).querySelector(
        'input[type="checkbox"]'
      ) as HTMLInputElement
    const requeueBtn = (): HTMLElement =>
      screen.getByText('Xếp lại lịch đã chọn').closest('button') as HTMLElement
    const cancelBulkBtn = (): HTMLElement =>
      screen.getByText('Hủy đã chọn').closest('button') as HTMLElement

    fireEvent.click(checkboxFor('ig-already-created.mp4'))
    expect(screen.getByText('Đã chọn 1 mục')).toBeInTheDocument()
    expect(requeueBtn()).toBeDisabled()
    expect(cancelBulkBtn()).toBeEnabled()
    expect(screen.getByText(/đã có ID trên nền tảng/i)).toBeInTheDocument()

    fireEvent.click(checkboxFor('alpha-review.mp4'))
    expect(screen.getByText('Đã chọn 2 mục')).toBeInTheDocument()
    expect(requeueBtn()).toBeEnabled()
    expect(screen.getByText(/chưa có ID trên nền tảng/i)).toBeInTheDocument()

    fireEvent.click(requeueBtn())
    await waitFor(() => {
      expect(props.onRequeueReviewBulk).toHaveBeenCalledWith(expect.arrayContaining([104, 107]))
    })
    await waitFor(() => {
      expect(screen.queryByText(/Đã chọn/)).not.toBeInTheDocument()
    })

    fireEvent.click(checkboxFor('ig-comment-fail.mp4'))
    expect(requeueBtn()).toBeDisabled()
    fireEvent.click(cancelBulkBtn())
    const confirmButton = (await screen.findByText('Xác nhận hủy')).closest('button') as HTMLElement
    fireEvent.click(confirmButton)

    await waitFor(() => {
      expect(props.onCancelBulk).toHaveBeenCalledWith([105])
    })
  })

  it('shows Trộn thứ tự and per-row Lên/Xuống controls on single-channel Chờ đăng only for unlocked scheduled items', async () => {
    const queue: QueueItem[] = [
      {
        ...makeQueue()[0],
        id: 101,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-1.mp4',
        scheduledAt: '2026-12-16T02:00:00.000Z',
        locked: false,
        state: 'scheduled'
      },
      {
        ...makeQueue()[1],
        id: 102,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-locked.mp4',
        scheduledAt: '2026-12-16T05:30:00.000Z',
        locked: true,
        state: 'scheduled'
      },
      {
        ...makeQueue()[0],
        id: 112,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-2.mp4',
        scheduledAt: '2026-12-17T02:00:00.000Z',
        locked: false,
        state: 'scheduled'
      },
      {
        ...makeQueue()[0],
        id: 113,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-3.mp4',
        scheduledAt: '2026-12-18T02:00:00.000Z',
        locked: false,
        state: 'scheduled'
      },
      {
        ...makeQueue()[2],
        id: 114,
        channelId: 'facebook:p1',
        videoPath: 'C:/videos/alpha-retry.mp4',
        scheduledAt: '2026-12-18T05:00:00.000Z',
        locked: false,
        state: 'retry_wait'
      }
    ]
    const onReorderItem = vi.fn().mockResolvedValue(undefined)
    const onShuffleChannel = vi.fn().mockResolvedValue(3)
    const { props } = renderQueuePage({ queue, onReorderItem, onShuffleChannel })

    expect(screen.queryByText('Trộn thứ tự')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Lên')).not.toBeInTheDocument()

    const switcher = screen.getByLabelText('Danh sách kênh')
    fireEvent.click(within(switcher).getByText('Page Hoa Alpha'))

    const shuffleBtn = screen.getByText('Trộn thứ tự').closest('button') as HTMLElement
    expect(shuffleBtn).toBeEnabled()

    const rowFor = (filename: string): HTMLElement =>
      screen.getByText(filename).closest('tr') as HTMLElement

    const firstUp = within(rowFor('alpha-1.mp4')).getByLabelText('Lên')
    const firstDown = within(rowFor('alpha-1.mp4')).getByLabelText('Xuống')
    expect(firstUp).toBeDisabled()
    expect(firstDown).toBeEnabled()

    expect(within(rowFor('alpha-locked.mp4')).queryByLabelText('Lên')).not.toBeInTheDocument()
    expect(within(rowFor('alpha-locked.mp4')).queryByLabelText('Xuống')).not.toBeInTheDocument()

    const midUp = within(rowFor('alpha-2.mp4')).getByLabelText('Lên')
    const midDown = within(rowFor('alpha-2.mp4')).getByLabelText('Xuống')
    expect(midUp).toBeEnabled()
    expect(midDown).toBeEnabled()

    const lastUp = within(rowFor('alpha-3.mp4')).getByLabelText('Lên')
    const lastDown = within(rowFor('alpha-3.mp4')).getByLabelText('Xuống')
    expect(lastUp).toBeEnabled()
    expect(lastDown).toBeDisabled()

    expect(within(rowFor('alpha-retry.mp4')).queryByLabelText('Lên')).not.toBeInTheDocument()
    expect(within(rowFor('alpha-retry.mp4')).queryByLabelText('Xuống')).not.toBeInTheDocument()

    fireEvent.click(firstDown)
    await waitFor(() => {
      expect(props.onReorderItem).toHaveBeenCalledWith(101, 'down')
    })
    expect(document.querySelector('.ant-drawer')).toBeNull()

    fireEvent.click(midUp)
    await waitFor(() => {
      expect(props.onReorderItem).toHaveBeenCalledWith(112, 'up')
    })
    expect(document.querySelector('.ant-drawer')).toBeNull()

    fireEvent.click(shuffleBtn)
    expect(
      await screen.findByText(
        'Chỉ hoán đổi giờ giữa các bài chưa khóa; các bài Đặt tay được giữ nguyên.'
      )
    ).toBeInTheDocument()
    const popover = document.querySelector('.ant-popover') as HTMLElement
    expect(popover).not.toBeNull()
    fireEvent.click(within(popover).getByText('Trộn thứ tự').closest('button') as HTMLElement)

    await waitFor(() => {
      expect(props.onShuffleChannel).toHaveBeenCalledWith('facebook:p1')
    })

    fireEvent.click(within(switcher).getByText('Page Gia Dụng Beta'))
    const actionsBar = document.querySelector('.queue-workspace-actions') as HTMLElement
    expect(within(actionsBar).getByText('Trộn thứ tự').closest('button')).toBeDisabled()
  })
})
