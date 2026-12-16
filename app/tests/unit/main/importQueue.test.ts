import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import ExcelJS from 'exceljs'
import { expect, it } from 'vitest'
import { readImport } from '../../../src/main/import/readImport'

it('reads workbook rows in order and rejects paths outside the selected folder', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'handle-tt-import-'))
  try {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Reels')
    sheet.addRows([
      ['caption', 'video_filename', 'comment'],
      ['Nội dung', 'clip.mp4', 'Link https://example.com/product'],
      ['Invalid', '../escape.mp4', ''],
      ['Missing', 'missing.mp4', '']
    ])
    const file = join(folder, 'reels.xlsx')
    await workbook.xlsx.writeFile(file)
    await writeFile(join(folder, 'clip.mp4'), Buffer.from('0000ftypisom'))
    const rows = await readImport(file, folder, async () => null)
    expect(rows.map((row) => row.rowNumber)).toEqual([2, 3, 4])
    expect(rows[0]).toMatchObject({
      caption: 'Nội dung',
      error: null,
      videoPath: await realpath(join(folder, 'clip.mp4'))
    })
    expect(rows[1].error).toMatch(/tên file/)
    expect(rows[2].error).toMatch(/Không tìm thấy/)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('reads 5-column workbook (video_filename, title, description, tag, comment) and rejects mixing caption with title/description', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'handle-tt-import-5col-'))
  try {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Shorts')
    sheet.addRows([
      ['video_filename', 'title', 'description', 'tag', 'comment'],
      ['clip.mp4', 'Tiêu đề Shorts', 'Mô tả sản phẩm', 'review, #gia dung, review', 'Mua ngay'],
      ['clip.mp4', '', 'Chỉ có mô tả cho Facebook', '', ''],
      ['clip.mp4', '', '', '', '']
    ])
    const file = join(folder, 'shorts.xlsx')
    await workbook.xlsx.writeFile(file)
    await writeFile(join(folder, 'clip.mp4'), Buffer.from('0000ftypisom'))

    const rows = await readImport(file, folder, async () => null)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      rowNumber: 2,
      filename: 'clip.mp4',
      title: 'Tiêu đề Shorts',
      description: 'Mô tả sản phẩm',
      tags: ['review', 'gia dung'],
      caption: 'Tiêu đề Shorts\n\nMô tả sản phẩm\n\n#review #giadung',
      comment: 'Mua ngay',
      legacyFormat: false,
      error: null
    })
    expect(rows[1]).toMatchObject({
      rowNumber: 3,
      title: '',
      description: 'Chỉ có mô tả cho Facebook',
      tags: [],
      caption: 'Chỉ có mô tả cho Facebook',
      legacyFormat: false,
      error: null
    })
    expect(rows[2].error).toBeTruthy()

    const mixedWorkbook = new ExcelJS.Workbook()
    const mixedSheet = mixedWorkbook.addWorksheet('Mixed')
    mixedSheet.addRows([
      ['video_filename', 'caption', 'title', 'comment'],
      ['clip.mp4', 'Caption cũ', 'Tiêu đề mới', '']
    ])
    const mixedFile = join(folder, 'mixed.xlsx')
    await mixedWorkbook.xlsx.writeFile(mixedFile)
    await expect(readImport(mixedFile, folder, async () => null)).rejects.toThrow(/caption/i)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('saves row-level channel assignments with independent, persistent schedules', async () => {
  const { ImportQueue } = await import('../../../src/main/import/importQueue')
  const queue = new ImportQueue(':memory:')
  try {
    queue.saveChannels([
      { id: 'facebook:f', name: 'Page', platform: 'facebook' },
      { id: 'instagram:i', name: 'Instagram', platform: 'instagram' }
    ])
    const entry = { videoPath: 'clip.mp4', caption: 'Caption', comment: '' }
    const now = new Date('2026-12-11T00:00:00Z')
    const rows = [
      { ...entry, channelIds: ['facebook:f', 'instagram:i'] },
      { ...entry, channelIds: ['instagram:i'] }
    ]
    expect(queue.add('batch-a', rows, now)).toBe(3)
    expect(queue.add('batch-a', rows, now)).toBe(3)
    expect(queue.list().map(({ channelId, scheduledAt }) => [channelId, scheduledAt])).toEqual([
      ['facebook:f', '2026-12-11T02:00:00.000Z'],
      ['instagram:i', '2026-12-11T02:00:00.000Z'],
      ['instagram:i', '2026-12-11T05:00:00.000Z']
    ])
    expect(() =>
      queue.add('batch-b', [rows[0], { ...entry, channelIds: ['missing'] }], now)
    ).toThrow()
    expect(queue.list()).toHaveLength(3)
  } finally {
    queue.close()
  }
})
