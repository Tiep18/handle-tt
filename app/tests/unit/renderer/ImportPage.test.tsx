import './testSetup'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Channel, ImportPreview, MetaConnectionSummary } from '../../../src/shared/importTypes'
import { ImportPage } from '../../../src/renderer/src/pages/ImportPage'
import { handleTtTheme } from '../../../src/renderer/src/styles/theme'

function makeConnections(): MetaConnectionSummary[] {
  return [
    {
      id: 'meta:u1',
      provider: 'meta',
      metaUserId: 'u1',
      name: 'Tài khoản Chính',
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
      id: 'youtube:g1',
      provider: 'youtube',
      externalAccountId: 'g1',
      name: 'Google Kênh Shorts',
      appId: 'yt-client-1',
      configId: '',
      graphVersion: '',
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
      name: 'Page Hoa 1',
      platform: 'facebook',
      connectionId: 'meta:u1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null
    },
    {
      id: 'facebook:p2',
      name: 'Page Gia Dụng 2',
      platform: 'facebook',
      connectionId: 'meta:u1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null
    },
    {
      id: 'instagram:ig1',
      name: 'IG Hoa 1',
      platform: 'instagram',
      connectionId: 'meta:u1',
      enabled: true,
      linkedPageId: 'p1',
      lastImportDir: null
    },
    {
      id: 'youtube:yt1',
      name: 'Shorts Chính',
      platform: 'youtube',
      connectionId: 'youtube:g1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null,
      youtubePrivacy: 'public',
      youtubeMadeForKids: false
    },
    {
      id: 'youtube:yt2',
      name: 'Shorts Phụ',
      platform: 'youtube',
      connectionId: 'youtube:g1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null,
      youtubePrivacy: 'unlisted',
      youtubeMadeForKids: false
    }
  ]
}

function makeRow(
  overrides: Partial<ImportPreview['rows'][number]> &
    Pick<ImportPreview['rows'][number], 'rowNumber'>
): ImportPreview['rows'][number] {
  const caption = overrides.caption ?? overrides.description ?? overrides.title ?? 'Nội dung mẫu'
  return {
    filename: `clip-${overrides.rowNumber}.mp4`,
    videoPath: `C:/videos/clip-${overrides.rowNumber}.mp4`,
    title: overrides.legacyFormat ? '' : 'Tiêu đề mặc định',
    description: caption,
    tags: [],
    caption,
    comment: '',
    legacyFormat: false,
    error: null,
    warning: null,
    ...overrides
  }
}

function makePreview(rows: ImportPreview['rows']): ImportPreview {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    rows
  }
}

describe('ImportPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('starts with empty default channels when multiple channels are enabled and keeps confirm disabled until channels are chosen', async () => {
    const preview = makePreview([
      {
        rowNumber: 2,
        filename: 'clip-1.mp4',
        videoPath: 'C:/videos/clip-1.mp4',
        caption: 'Video 1',
        comment: 'Bình luận thường',
        error: null,
        warning: null
      }
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(1)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels().slice(0, 2)}
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    expect(
      screen.getByText(/không tự chọn tất cả để tránh đẩy nhầm nội dung giữa các Page/i)
    ).toBeInTheDocument()

    const defaultSelect = screen.getByRole('combobox', { name: 'Kênh mặc định cho cả file' })
    const selectContainer = defaultSelect.closest('.ant-select')!
    expect(within(selectContainer as HTMLElement).queryByText(/Page Hoa 1/)).not.toBeInTheDocument()
    expect(
      within(selectContainer as HTMLElement).queryByText(/Page Gia Dụng 2/)
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await waitFor(() => {
      expect(onPreview).toHaveBeenCalledWith(undefined)
    })

    const confirmButton = await screen.findByRole('button', { name: 'Xác nhận xếp lịch' })
    expect(confirmButton).toBeDisabled()
    expect(screen.getByText('0/1 dòng sẽ được đưa vào lịch')).toBeInTheDocument()

    // Select a single channel via default picker
    fireEvent.mouseDown(defaultSelect)
    fireEvent.click(await screen.findByText('Facebook · Page Hoa 1'))

    await waitFor(() => {
      expect(confirmButton).toBeEnabled()
    })
    fireEvent.click(confirmButton)

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        id: preview.id,
        acceptWarnings: false,
        rows: [{ rowNumber: 2, channelIds: ['facebook:p1'] }]
      })
    })
  })

  it('pre-selects initialChannelId only and adds linked Instagram sibling on clicking Thêm kênh liên kết', async () => {
    const preview = makePreview([
      {
        rowNumber: 2,
        filename: 'clip-1.mp4',
        videoPath: 'C:/videos/clip-1.mp4',
        caption: 'Video liên kết',
        comment: 'Bình luận không link',
        error: null,
        warning: null
      }
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(2)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          initialChannelId="facebook:p1"
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    const defaultSelect = screen.getByRole('combobox', { name: 'Kênh mặc định cho cả file' })
    const selectContainer = defaultSelect.closest('.ant-select') as HTMLElement
    expect(within(selectContainer).getByText('Facebook · Page Hoa 1')).toBeInTheDocument()
    expect(within(selectContainer).queryByText('Instagram · IG Hoa 1')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Thêm kênh liên kết' }))
    expect(within(selectContainer).getByText('Instagram · IG Hoa 1')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await waitFor(() => {
      expect(onPreview).toHaveBeenCalledWith('facebook:p1')
    })

    const confirmButton = await screen.findByRole('button', { name: 'Xác nhận xếp lịch' })
    fireEvent.click(confirmButton)

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        id: preview.id,
        acceptWarnings: false,
        rows: [{ rowNumber: 2, channelIds: ['facebook:p1', 'instagram:ig1'] }]
      })
    })
  })

  it('shows Instagram link warning alert when a preview row selects Instagram and has a URL in comment', async () => {
    const preview = makePreview([
      {
        rowNumber: 2,
        filename: 'clip-1.mp4',
        videoPath: 'C:/videos/clip-1.mp4',
        caption: 'Review sản phẩm',
        comment: 'Mua ngay tại https://shop.example/sp1',
        error: null,
        warning: null
      }
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          initialChannelId="instagram:ig1"
          onPreview={onPreview}
          onSave={vi.fn().mockResolvedValue(1)}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))

    expect(
      await screen.findByText(/link trong bình luận Instagram không bấm trực tiếp được/i)
    ).toBeInTheDocument()
  })

  it('shows same-platform multi-Page warning and disables confirm until checkbox is checked', async () => {
    const preview = makePreview([
      {
        rowNumber: 2,
        filename: 'clip-1.mp4',
        videoPath: 'C:/videos/clip-1.mp4',
        caption: 'Video trùng Page',
        comment: '',
        error: null,
        warning: null
      }
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(2)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await screen.findByText('clip-1.mp4')

    const rowSelect = screen.getByRole('combobox', { name: 'Kênh dòng 2' })
    fireEvent.mouseDown(rowSelect)
    fireEvent.click(await screen.findByText('Facebook · Page Hoa 1'))
    fireEvent.click(await screen.findByText('Facebook · Page Gia Dụng 2'))

    expect(
      await screen.findByText('Cảnh báo đăng cùng nội dung lên nhiều kênh cùng nền tảng')
    ).toBeInTheDocument()
    expect(screen.getByText(/Dòng 2/i)).toBeInTheDocument()

    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xếp lịch' })
    expect(confirmButton).toBeDisabled()

    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Tôi xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng'
      })
    )
    expect(confirmButton).toBeEnabled()

    fireEvent.click(confirmButton)
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        id: preview.id,
        acceptWarnings: true,
        rows: [{ rowNumber: 2, channelIds: ['facebook:p1', 'facebook:p2'] }]
      })
    })
  })

  it('shows 5-column fields and blocks scheduling when selecting a YouTube channel for a 5-column row with empty title or invalid tags', async () => {
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: 'missing-title.mp4',
        title: '',
        description: 'Mô tả 5 cột hợp lệ',
        tags: ['meovat', 'review'],
        caption: 'Mô tả 5 cột hợp lệ\n\n#meovat #review',
        comment: 'Bình luận 2',
        legacyFormat: false
      }),
      makeRow({
        rowNumber: 3,
        filename: 'bad-tag.mp4',
        title: 'Tiêu đề hợp lệ',
        description: 'Mô tả có tag lỗi',
        tags: ['bad<tag'],
        caption: 'Tiêu đề hợp lệ\n\nMô tả có tag lỗi',
        comment: 'Bình luận 3',
        legacyFormat: false
      })
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(2)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await screen.findByText('missing-title.mp4')

    expect(screen.getByRole('columnheader', { name: 'Tiêu đề' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Mô tả & Tag' })).toBeInTheDocument()
    expect(screen.getByText('Tiêu đề hợp lệ')).toBeInTheDocument()
    expect(screen.getByText('Mô tả 5 cột hợp lệ')).toBeInTheDocument()
    expect(screen.getByText('#meovat')).toBeInTheDocument()
    expect(screen.getByText('#review')).toBeInTheDocument()

    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xếp lịch' })
    expect(confirmButton).toBeDisabled()

    // Select YouTube on row 2 (empty title) -> error shown & confirm disabled
    const row2Select = screen.getByRole('combobox', { name: 'Kênh dòng 2' })
    fireEvent.mouseDown(row2Select)
    fireEvent.click(await screen.findByText('YouTube · Shorts Chính'))

    expect(
      await screen.findByText('Tiêu đề YouTube Shorts cần từ 1 đến 100 ký tự.')
    ).toBeInTheDocument()
    expect(confirmButton).toBeDisabled()

    // Switch row 2 back to Facebook -> error clears & confirm enables
    const row2Container = row2Select.closest('.ant-select') as HTMLElement
    const removeYt2 = row2Container.querySelector(
      '.ant-select-selection-item-remove'
    ) as HTMLElement
    fireEvent.click(removeYt2)
    fireEvent.mouseDown(row2Select)
    const fbOptionForRow2 = (await screen.findAllByText('Facebook · Page Hoa 1')).at(-1)!
    fireEvent.click(fbOptionForRow2)

    await waitFor(() => {
      expect(
        screen.queryByText('Tiêu đề YouTube Shorts cần từ 1 đến 100 ký tự.')
      ).not.toBeInTheDocument()
      expect(confirmButton).toBeEnabled()
    })

    // Select YouTube on row 3 (invalid tag '<') -> error shown & confirm disabled
    const row3Select = screen.getByRole('combobox', { name: 'Kênh dòng 3' })
    fireEvent.mouseDown(row3Select)
    const ytOptionForRow3 = (await screen.findAllByText('YouTube · Shorts Chính')).at(-1)!
    fireEvent.click(ytOptionForRow3)

    expect(
      await screen.findByText('Thẻ tag YouTube không được chứa ký tự < hoặc >.')
    ).toBeInTheDocument()
    expect(confirmButton).toBeDisabled()

    // Switch row 3 back to Facebook -> error clears & confirm enables
    const row3Container = row3Select.closest('.ant-select') as HTMLElement
    const removeYt3 = row3Container.querySelector(
      '.ant-select-selection-item-remove'
    ) as HTMLElement
    fireEvent.click(removeYt3)
    fireEvent.mouseDown(row3Select)
    const fbOptionForRow3 = (await screen.findAllByText('Facebook · Page Gia Dụng 2')).at(-1)!
    fireEvent.click(fbOptionForRow3)

    await waitFor(() => {
      expect(
        screen.queryByText('Thẻ tag YouTube không được chứa ký tự < hoặc >.')
      ).not.toBeInTheDocument()
      expect(confirmButton).toBeEnabled()
    })
  })

  it('shows legacy derived-title warning when selecting YouTube for a legacy 3-column workbook and requires ticking warning checkbox before saving', async () => {
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: 'legacy-clip.mp4',
        title: '',
        description: 'Dòng đầu làm tiêu đề\nChi tiết dòng 2',
        tags: [],
        caption: 'Dòng đầu làm tiêu đề\nChi tiết dòng 2',
        comment: '',
        legacyFormat: true
      })
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(1)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await screen.findByText('legacy-clip.mp4')

    expect(screen.queryByText(/File Excel 3 cột cũ không có cột title/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Chấp nhận cảnh báo/i })).not.toBeInTheDocument()

    const rowSelect = screen.getByRole('combobox', { name: 'Kênh dòng 2' })
    fireEvent.mouseDown(rowSelect)
    fireEvent.click(await screen.findByText('YouTube · Shorts Chính'))

    expect(await screen.findByText(/File Excel 3 cột cũ không có cột title/i)).toBeInTheDocument()

    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xếp lịch' })
    expect(confirmButton).toBeDisabled()

    const warningCheckbox = screen.getByRole('checkbox', { name: /Chấp nhận cảnh báo/i })
    fireEvent.click(warningCheckbox)
    expect(confirmButton).toBeEnabled()

    fireEvent.click(confirmButton)
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        id: preview.id,
        acceptWarnings: true,
        rows: [{ rowNumber: 2, channelIds: ['youtube:yt1'] }]
      })
    })
  })

  it('shows YouTube URL warning banner and same-platform multi-channel blocking when selecting 2+ YouTube channels on one row', async () => {
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: 'yt-multi.mp4',
        title: 'Review Shorts hay',
        description: 'Xem chi tiết tại https://shop.example/shorts',
        tags: ['shorts', 'review'],
        caption:
          'Review Shorts hay\n\nXem chi tiết tại https://shop.example/shorts\n\n#shorts #review',
        comment: '',
        legacyFormat: false
      })
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(2)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await screen.findByText('yt-multi.mp4')

    const rowSelect = screen.getByRole('combobox', { name: 'Kênh dòng 2' })
    fireEvent.mouseDown(rowSelect)
    fireEvent.click(await screen.findByText('YouTube · Shorts Chính'))
    fireEvent.click(await screen.findByText('YouTube · Shorts Phụ'))

    expect(await screen.findByText('Lưu ý liên kết ngoài trên YouTube Shorts')).toBeInTheDocument()
    expect(
      await screen.findByText('Cảnh báo đăng cùng nội dung lên nhiều kênh cùng nền tảng')
    ).toBeInTheDocument()
    expect(screen.getByText(/Dòng 2 \(2 kênh YouTube\)/i)).toBeInTheDocument()

    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xếp lịch' })
    expect(confirmButton).toBeDisabled()

    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Tôi xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng'
      })
    )
    expect(confirmButton).toBeEnabled()

    fireEvent.click(confirmButton)
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        id: preview.id,
        acceptWarnings: true,
        rows: [{ rowNumber: 2, channelIds: ['youtube:yt1', 'youtube:yt2'] }]
      })
    })
  })

  it('blocks scheduling when selecting Meta on a >2,200-char row and clears error when switching to YouTube', async () => {
    const longDescription = 'a'.repeat(2250)
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: 'long-desc.mp4',
        title: 'Tiêu đề ngắn',
        description: longDescription,
        tags: [],
        caption: `Tiêu đề ngắn\n\n${longDescription}`,
        comment: '',
        legacyFormat: false
      })
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(1)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await screen.findByText('long-desc.mp4')

    const rowSelect = screen.getByRole('combobox', { name: 'Kênh dòng 2' })
    fireEvent.mouseDown(rowSelect)
    fireEvent.click(await screen.findByText('Facebook · Page Hoa 1'))

    expect(
      await screen.findByText(
        'Caption sau khi ghép cho Facebook/Instagram cần có nội dung và tối đa 2.200 ký tự.'
      )
    ).toBeInTheDocument()
    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xếp lịch' })
    expect(confirmButton).toBeDisabled()

    const rowContainer = rowSelect.closest('.ant-select') as HTMLElement
    const removeFb = rowContainer.querySelector('.ant-select-selection-item-remove') as HTMLElement
    fireEvent.click(removeFb)
    fireEvent.mouseDown(rowSelect)
    fireEvent.click(await screen.findByText('YouTube · Shorts Chính'))

    await waitFor(() => {
      expect(
        screen.queryByText(
          'Caption sau khi ghép cho Facebook/Instagram cần có nội dung và tối đa 2.200 ký tự.'
        )
      ).not.toBeInTheDocument()
      expect(confirmButton).toBeEnabled()
    })
  })

  it('requires both blocking warning and same-platform checkboxes before enabling confirm when both apply', async () => {
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: 'legacy-multi-yt.mp4',
        title: '',
        description: 'Dòng đầu làm tiêu đề\nChi tiết',
        tags: [],
        caption: 'Dòng đầu làm tiêu đề\nChi tiết',
        comment: '',
        legacyFormat: true
      })
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(2)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await screen.findByText('legacy-multi-yt.mp4')

    const rowSelect = screen.getByRole('combobox', { name: 'Kênh dòng 2' })
    fireEvent.mouseDown(rowSelect)
    fireEvent.click(await screen.findByText('YouTube · Shorts Chính'))
    fireEvent.click(await screen.findByText('YouTube · Shorts Phụ'))

    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xếp lịch' })
    const warningCheckbox = await screen.findByRole('checkbox', { name: /Chấp nhận cảnh báo/i })
    const samePlatformCheckbox = await screen.findByRole('checkbox', {
      name: 'Tôi xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng'
    })

    expect(confirmButton).toBeDisabled()

    fireEvent.click(warningCheckbox)
    expect(confirmButton).toBeDisabled()

    fireEvent.click(samePlatformCheckbox)
    expect(confirmButton).toBeEnabled()

    fireEvent.click(confirmButton)
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        id: preview.id,
        acceptWarnings: true,
        rows: [{ rowNumber: 2, channelIds: ['youtube:yt1', 'youtube:yt2'] }]
      })
    })
  })

  it('uses fixed table layout with 960px budget and ellipsis cells for long filenames and titles', async () => {
    const longFilename =
      '20261130_7713849187753790741_Me_man_cai_mau_vang_nay_qua_miellebloombead_beads.mp4'
    const longTitle = 'Tiêu đề rất dài để kiểm tra tableLayout fixed trên ImportPage'
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: longFilename,
        title: longTitle,
        description: 'Mô tả ngắn',
        comment: 'Bình luận dài để kiểm tra cắt gọn'
      })
    ])

    const { container } = render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          initialPreview={preview}
          onPreview={vi.fn().mockResolvedValue(preview)}
          onSave={vi.fn().mockResolvedValue(1)}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    const table = container.querySelector('.ant-table-content table') as HTMLElement | null
    expect(table).not.toBeNull()
    expect(table!.style.tableLayout).toBe('fixed')
    expect(table!.style.width).toBe('960px')
    expect(table!.style.minWidth).toBe('100%')

    const videoSpan = screen.getByText(longFilename)
    expect(videoSpan).toHaveClass('table-ellipsis-cell')
    expect(videoSpan).toHaveAttribute('title', longFilename)

    const titleSpan = screen.getByText(longTitle)
    expect(titleSpan).toHaveClass('table-ellipsis-cell')
    expect(titleSpan).toHaveAttribute('title', longTitle)
  })

  it('auto-excludes duplicate channels from defaults dynamically and allows saving remaining channels without extra warning', async () => {
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: 'already-on-fb.mp4',
        title: 'Video đã đăng FB',
        description: 'Mô tả hợp lệ',
        existingByChannel: { 'facebook:p1': 'completed' }
      })
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(1)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await screen.findByText('already-on-fb.mp4')

    // Dynamically change defaults to include both facebook:p1 (duplicate) and youtube:yt1 (new)
    const defaultSelect = screen.getByRole('combobox', { name: 'Kênh mặc định cho cả file' })
    fireEvent.mouseDown(defaultSelect)
    fireEvent.click(await screen.findByText('Facebook · Page Hoa 1'))
    fireEvent.click(await screen.findByText('YouTube · Shorts Chính'))

    const row2Select = screen.getByRole('combobox', { name: 'Kênh dòng 2' })
    const row2Container = row2Select.closest('.ant-select') as HTMLElement
    expect(within(row2Container).queryByText('Facebook · Page Hoa 1')).not.toBeInTheDocument()
    expect(within(row2Container).getByText('YouTube · Shorts Chính')).toBeInTheDocument()

    expect(await screen.findByText(/Đã bỏ qua: Page Hoa 1 \(Đã đăng\)/i)).toBeInTheDocument()
    expect(screen.getByText(/Đã tự bỏ qua 1 lượt kênh trùng video/i)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Chấp nhận cảnh báo/i })).not.toBeInTheDocument()

    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xếp lịch' })
    expect(confirmButton).toBeEnabled()
    fireEvent.click(confirmButton)

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        id: preview.id,
        acceptWarnings: false,
        rows: [{ rowNumber: 2, channelIds: ['youtube:yt1'] }]
      })
    })
  })

  it('requires warning and same-platform checkboxes when manually re-selecting a duplicate channel with another same-platform channel', async () => {
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: 'reup-clip.mp4',
        title: 'Video đăng lại',
        description: 'Mô tả đăng lại',
        existingByChannel: { 'facebook:p1': 'completed' }
      })
    ])
    const onPreview = vi.fn().mockResolvedValue(preview)
    const onSave = vi.fn().mockResolvedValue(3)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          initialChannelId="facebook:p1"
          onPreview={onPreview}
          onSave={onSave}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    // Add youtube:yt1 to defaults alongside initial facebook:p1
    const defaultSelect = screen.getByRole('combobox', { name: 'Kênh mặc định cho cả file' })
    fireEvent.mouseDown(defaultSelect)
    fireEvent.click(await screen.findByText('YouTube · Shorts Chính'))

    fireEvent.click(screen.getByRole('button', { name: 'Chọn file Excel và thư mục video' }))
    await screen.findByText('reup-clip.mp4')

    const row2Select = screen.getByRole('combobox', { name: 'Kênh dòng 2' })
    const row2Container = row2Select.closest('.ant-select') as HTMLElement
    expect(within(row2Container).queryByText('Facebook · Page Hoa 1')).not.toBeInTheDocument()
    expect(within(row2Container).getByText('YouTube · Shorts Chính')).toBeInTheDocument()

    // Manually re-add facebook:p1 and also facebook:p2 to trigger both duplicate & same-platform gates
    fireEvent.mouseDown(row2Select)
    const fb1Options = await screen.findAllByText('Facebook · Page Hoa 1')
    fireEvent.click(fb1Options.at(-1)!)
    const fb2Options = await screen.findAllByText('Facebook · Page Gia Dụng 2')
    fireEvent.click(fb2Options.at(-1)!)

    expect(
      await screen.findByText(/Video đã từng có trên: Page Hoa 1 \(Đã đăng\)/i)
    ).toBeInTheDocument()

    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xếp lịch' })
    const warningCheckbox = await screen.findByRole('checkbox', { name: /Chấp nhận cảnh báo/i })
    const samePlatformCheckbox = await screen.findByRole('checkbox', {
      name: 'Tôi xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng'
    })

    expect(confirmButton).toBeDisabled()

    fireEvent.click(warningCheckbox)
    expect(confirmButton).toBeDisabled()

    fireEvent.click(samePlatformCheckbox)
    expect(confirmButton).toBeEnabled()

    fireEvent.click(confirmButton)
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        id: preview.id,
        acceptWarnings: true,
        rows: [{ rowNumber: 2, channelIds: ['youtube:yt1', 'facebook:p1', 'facebook:p2'] }]
      })
    })
  })

  it('validates dropped files and calls onPreviewFile for a single .xlsx drop', async () => {
    const preview = makePreview([
      makeRow({
        rowNumber: 2,
        filename: 'dropped-clip.mp4',
        title: 'Video kéo thả',
        description: 'Mô tả từ file kéo thả'
      })
    ])
    const onPreviewFile = vi.fn().mockResolvedValue(preview)

    render(
      <ConfigProvider theme={handleTtTheme}>
        <ImportPage
          connections={makeConnections()}
          channels={makeChannels()}
          initialChannelId="facebook:p1"
          onPreview={vi.fn()}
          onPreviewFile={onPreviewFile}
          onSave={vi.fn().mockResolvedValue(1)}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    const dropzone = screen.getByRole('region', { name: /Vùng kéo-thả file Excel/i })

    fireEvent.dragOver(dropzone, { dataTransfer: { files: [] } })
    expect(dropzone).toHaveClass('import-dropzone--active')
    fireEvent.dragLeave(dropzone)
    expect(dropzone).not.toHaveClass('import-dropzone--active')

    // Reject non-.xlsx file
    const badFile = new File(['abc'], 'notes.txt', { type: 'text/plain' })
    fireEvent.drop(dropzone, { dataTransfer: { files: [badFile] } })
    expect(await screen.findByText(/Chỉ hỗ trợ file Excel \(\.xlsx\)/i)).toBeInTheDocument()
    expect(onPreviewFile).not.toHaveBeenCalled()

    // Reject multiple files
    const xlsx1 = new File(['1'], 'one.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    })
    const xlsx2 = new File(['2'], 'two.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    })
    fireEvent.drop(dropzone, { dataTransfer: { files: [xlsx1, xlsx2] } })
    expect(await screen.findByText(/Chỉ hỗ trợ kéo-thả 1 file Excel/i)).toBeInTheDocument()
    expect(onPreviewFile).not.toHaveBeenCalled()

    // Accept single .xlsx file
    fireEvent.drop(dropzone, { dataTransfer: { files: [xlsx1] } })
    await waitFor(() => {
      expect(onPreviewFile).toHaveBeenCalledWith(xlsx1, 'facebook:p1')
    })
    expect(await screen.findByText('dropped-clip.mp4')).toBeInTheDocument()
    expect(screen.queryByText(/Chỉ hỗ trợ file Excel/i)).not.toBeInTheDocument()
  })
})
