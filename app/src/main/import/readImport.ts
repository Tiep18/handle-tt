import { execFile } from 'node:child_process'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import ExcelJS from 'exceljs'
import type { ImportRow } from '../../shared/importTypes'

const run = promisify(execFile)
export const maxImportRows = 500

async function inspectVideo(path: string): Promise<string | null> {
  try {
    const { stdout } = await run(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=display_aspect_ratio',
        '-of',
        'csv=p=0',
        path
      ],
      { windowsHide: true, timeout: 5000, maxBuffer: 4096 }
    )
    return stdout.trim() === '9:16' ? null : 'Chưa xác nhận được tỷ lệ 9:16 của video.'
  } catch {
    return 'Không kiểm tra được tỷ lệ video. Kiểm tra file và cài FFprobe nếu cần.'
  }
}

export async function readImport(
  workbookPath: string,
  directory: string,
  probe = inspectVideo
): Promise<ImportRow[]> {
  if ((await stat(workbookPath)).size > 10 * 1024 * 1024) {
    throw new Error('File Excel vượt quá 10 MB.')
  }
  const root = await realpath(directory)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(workbookPath)
  const sheet = workbook.worksheets[0]
  if (!sheet) throw new Error('File Excel chưa có trang tính.')
  const expected = ['video_filename', 'caption', 'comment']
  const columns = new Map<string, number>()
  sheet.getRow(1).eachCell((cell, index) => {
    const header = cell.text.trim().toLowerCase()
    if (!expected.includes(header)) return
    if (columns.has(header)) throw new Error(`Cột ${header} xuất hiện nhiều lần.`)
    columns.set(header, index)
  })
  const missing = expected.filter((header) => !columns.has(header))
  if (missing.length) throw new Error(`Thiếu cột Excel: ${missing.join(', ')}.`)

  const rows: ImportRow[] = []
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return
    const values = expected.map((header) => row.getCell(columns.get(header)!).text.trim())
    if (values.every((value) => !value)) return
    if (rows.length === maxImportRows) throw new Error('Mỗi file Excel tối đa 500 dòng nội dung.')
    const [filename, caption, comment] = values
    rows.push({
      rowNumber,
      filename,
      caption,
      comment,
      videoPath: null,
      error: null,
      warning: null
    })
  })
  if (!rows.length) throw new Error('Trang tính đầu tiên chưa có nội dung.')
  const warnings = new Map<string, string | null>()
  for (const row of rows) {
    if (
      !/^[^<>:"/\\|?*]+\.mp4$/i.test(row.filename) ||
      [...row.filename].some((char) => char.charCodeAt(0) < 32)
    ) {
      row.error = 'Nhập tên file .mp4 trong thư mục video.'
    } else if (!row.caption || row.caption.length > 2200) {
      row.error = 'Caption cần có nội dung và tối đa 2.200 ký tự.'
    } else {
      try {
        const path = await realpath(join(root, row.filename))
        const child = relative(root, path)
        if (!child || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) {
          row.error = 'File video nằm ngoài thư mục đã chọn.'
          continue
        }
        if (!(await stat(path)).isFile()) throw new Error('Not a file')
        const file = await open(path, 'r')
        try {
          const header = Buffer.alloc(8)
          const { bytesRead } = await file.read(header)
          if (bytesRead !== 8 || header.toString('ascii', 4) !== 'ftyp') {
            row.error = 'File không có định dạng MP4 hợp lệ.'
            continue
          }
        } finally {
          await file.close()
        }
        row.videoPath = path
        if (!warnings.has(path)) warnings.set(path, await probe(path))
        row.warning = warnings.get(path) ?? null
      } catch {
        row.error = 'Không tìm thấy hoặc không đọc được video trong thư mục đã chọn.'
      }
    }
  }
  return rows
}
