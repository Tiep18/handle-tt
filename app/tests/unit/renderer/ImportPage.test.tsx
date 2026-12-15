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
    }
  ]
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
        acceptWarnings: false,
        rows: [{ rowNumber: 2, channelIds: ['facebook:p1', 'facebook:p2'] }]
      })
    })
  })
})
