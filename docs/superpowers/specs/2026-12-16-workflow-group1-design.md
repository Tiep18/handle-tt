# Thiết kế Nhóm 1 — Chống đăng trùng, Kéo-thả Excel, Thao tác hàng loạt & Mẫu xuất Excel

**Ngày:** 2026-12-16  
**Phạm vi:** 2 dự án cục bộ trên Windows — `d:\Tiep\My\handle-tt` và `D:\Tiep\My\batch-download`

---

## 1. Mục tiêu & Lý do (Intent & Why)

Luồng vận hành hằng ngày gồm hai bước liên tiếp: **tải/cập nhật video + xuất file `.xlsx` ở `batch-download`**, sau đó **nhập file `.xlsx` đó để xếp lịch đăng đa kênh ở `handle-tt`**. Khi chạy thực tế lặp lại hằng ngày, người dùng gặp 4 điểm ma sát trực tiếp:

1. Khi quét thêm video mới trong `batch-download`, file `<channel>.xlsx` chứa lẫn cả video cũ và video mới; nếu nhập lại vào `handle-tt`, các kênh cũ rất dễ bị lên lịch lại cùng video.
2. Khi mở `Import Studio` trên `handle-tt`, luôn phải qua 2 hộp thoại liên tiếp dù thư mục `videos/` nằm ngay cạnh file `.xlsx`.
3. Khi cần hủy nhiều bài đang chờ, xếp lại lịch nhiều bài lỗi, ưu tiên clip hoặc trộn thứ tự đăng trên 1 kênh, hiện phải bấm từng dòng.
4. Khi xuất Excel ở `batch-download`, chưa có nơi gắn sẵn `comment` mặc định (link affiliate), hậu tố `description`, `#hashtag` cố định và lọc video quá dài sang sheet `Skipped`.

### Mục tiêu (Goals)

- **`handle-tt` — Chống đăng trùng theo kênh (Phương án A):** Ở bước xem trước nhập Excel, kiểm tra tên file (`video_filename`) trên từng kênh đối với các bài chưa hủy (`state <> 'cancelled'`), tự loại bỏ các kênh đã có video khỏi dòng đó kèm nhãn trạng thái, đồng thời cho phép người dùng chọn lại thủ công nếu cố ý re-up (kèm cảnh báo và xác nhận bắt buộc ở cả UI lẫn `import:save`).
- **`handle-tt` — Kéo-thả `.xlsx` vào `Import Studio`:** Hỗ trợ kéo-thả trực tiếp 1 file `.xlsx` vào vùng chọn file; nếu thư mục `videos/` cùng cấp tồn tại thì đọc và mở bảng xem trước ngay (0 hộp thoại), nếu không thì chỉ mở 1 hộp thoại chọn thư mục video.
- **`handle-tt` — Thao tác hàng loạt & đổi thứ tự trên `Hàng đợi`:** Tích chọn nhiều dòng để hủy hàng loạt hoặc xếp lại lịch hàng loạt (chỉ với bài `review` chưa có `remotePostId`); khi đang chọn 1 kênh ở tab `Chờ đăng`, cho phép đổi vị trí `↑ / ↓` hoặc **Trộn thứ tự** giữa các bài `scheduled` chưa khóa giờ.
- **`batch-download` — Mẫu nội dung & lọc thời lượng khi xuất Excel (Phương án 1):** Thêm `ExportTemplate` (`default_comment`, `description_suffix`, `extra_tags`, `max_duration_seconds`) lưu mặc định chung trong `settings.json` và ghi đè riêng theo từng kênh trong `<channel>/metadata.json`, kèm cập nhật `README.md`.

### Ngoài phạm vi & Ràng buộc an toàn (Non-Goals & Anti-Goals)

- **Không** băm SHA-256 toàn bộ nội dung file `.mp4` (chậm khi xem trước hàng chục video; người dùng chưa có dữ liệu cũ cần migrate và `batch-download` đặt tên file ổn định theo `YYYYMMDD_<video_id>_...`).
- **Không** tự động dồn lại (`reflow`) lịch của các bài còn lại khi hủy hàng loạt, khớp hành vi hủy từng bài hiện tại.
- **Không** cho phép hủy bài đang chạy hoặc đã hoàn tất (`publishing`, `comment_pending`, `commenting`, `completed`, `cancelled`).
- **Không** bao giờ tự động hoặc hàng loạt xếp lại lịch (`requeue`) cho bài `review` đã có `remotePostId !== null` để chống đăng trùng trên nền tảng.
- **Không** dịch chuyển hoặc ghi đè giờ của bài **Đặt tay** (`locked = 1`) khi thực hiện `↑ / ↓` hoặc **Trộn thứ tự**.

---

## 2. Phương án kiến trúc đã chọn (Approaches)

- **Cách 1 (Đã chọn — Tương thích ngược hoàn toàn, dựa trên schema SQLite/JSON hiện có):**
  - **`handle-tt`:** Truy vấn trùng lặp trực tiếp trên bảng `import_queue` (`state <> 'cancelled'`) so khớp `basename(videoPath)` không phân biệt hoa thường; thao tác hàng loạt và hoán đổi `scheduledAt` dùng các SQLite transaction đặt giá trị tạm `swap:<id>` để vượt qua unique index `(channelId, scheduledAt)` tương tự `reflowChannel`; kéo-thả dùng `webUtils.getPathForFile(file)` trong `preload` (tương thích `sandbox: true`, `contextIsolation: true`).
  - **`batch-download`:** Bổ sung `ExportTemplate` mặc định rỗng vào `AppSettings` và `export_template: ExportTemplate | None = None` vào `ChannelMetadata` (`pydantic` v2 đọc trực tiếp file JSON cũ mà không cần migrate), giữ nguyên mẫu riêng của kênh qua các lần quét lại trong `YtDlpService._persist_and_export`.
- **Cách 2 (Đã loại — Băm SHA-256 video & bảng `published_hashes` riêng):** Phát hiện được cả file đổi tên nhưng làm chậm bước xem trước Excel trên các video dài và không cần thiết cho luồng `batch-download` → `handle-tt`.

---

## 3. Ràng buộc kỹ thuật

- **`handle-tt`:**
  - Electron `BrowserWindow` giữ `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`; không truy cập `File.path` bị gỡ bỏ mà dùng `webUtils.getPathForFile` bên trong `app/src/preload/index.ts`.
  - Node 22 `node:sqlite` với unique partial index trên `(channelId, scheduledAt)` khi `state <> 'cancelled'` → mọi hoán đổi nhiều dòng phải qua bước gán tạm `swap:${id}` trong cùng 1 transaction.
  - Toàn bộ nhãn/cảnh báo hiển thị tiếng Việt có dấu; chạy sạch `npm run typecheck`, `npx eslint --max-warnings=0`, `npm run test:run`, `npm run build`.
- **`batch-download`:**
  - Python 3.10+, FastAPI, Pydantic v2, OpenPyXL; ghi file cấu hình atomic qua `_atomic_write_text`.
  - Giữ tương thích tuyệt đối cấu trúc 16 cột sheet `Videos` (`video_filename`, `title`, `description`, `tag`, `comment`, ...) và sheet `Skipped` (8 cột).
  - Xử lý khóa file Excel (`ExcelLockedError`) nhẹ nhàng: khi lưu mẫu riêng cho kênh từ UI, luôn lưu `metadata.json` trước, sau đó gọi `export_channel_excel`; nếu file `.xlsx` đang mở trong Microsoft Excel, vẫn trả HTTP 200 kèm `excel_locked_message` để UI hiện nút **Xuất lại Excel** thay vì làm mất cấu hình vừa nhập.

---

## 4. Thiết kế chi tiết

### Phần A — `handle-tt`: Chống đăng trùng theo kênh & Kéo-thả `.xlsx`

1. **Kiểu dùng chung (`app/src/shared/importTypes.ts`, `importWarnings.ts`):**
   - Thêm `DuplicateChannelState = 'scheduled' | 'publishing' | 'retry_wait' | 'comment_pending' | 'commenting' | 'completed' | 'comment_failed' | 'review' | 'comment_review'` (alias hoặc trích từ `Exclude<QueueState, 'cancelled'>`).
   - Thêm thuộc tính tùy chọn `existingByChannel?: Record<string, QueueState>` trên `ImportRow`.
   - Thêm `previewFile?(filePath: string, preferredChannelId?: string): Promise<ImportPreview | null>` trên `ImportApi`.
   - Thêm helper `findDuplicateChannelRows(rows, selectedChannelsForRow, channelById)` trong `importWarnings.ts` trả về danh sách `{ rowNumber, filename, conflicts: Array<{ channelId, channelName, state }> }`.

2. **SQLite & IPC (`app/src/main/import/importQueue.ts`, `registerImport.ts`, `app/src/preload/index.ts`):**
   - Thêm `ImportQueue.findExistingByFilename(filenames: string[]): Map<string, Record<string, QueueState>>`:
     - Chuẩn hóa tên file về `lowercase` + `basename`.
     - Truy vấn các dòng `state <> 'cancelled'`, lấy trạng thái theo mức ưu tiên (`completed` > `publishing`/`comment_pending`/`commenting` > `scheduled`/`retry_wait` > `review`/`comment_failed`/`comment_review` hoặc giữ trạng thái mới nhất / active nhất cho từng cặp `(lowerBasename, channelId)`).
   - Gắn helper dùng chung `buildPreview(workbookPath: string, videosDir: string, preferredChannelId?: string)` cho cả `import:preview` và `import:previewPath`:
     - Kiểm tra `workbookPath` tồn tại, đuôi `.xlsx` (không phân biệt hoa thường).
     - Nếu gọi qua `import:previewPath`: kiểm tra `join(dirname(workbookPath), 'videos')` có phải thư mục không; nếu có thì dùng luôn không mở dialog, nếu không mới mở `dialog.showOpenDialog` chọn thư mục video.
     - Đọc danh sách dòng qua `readImportImpl`, bổ sung `existingByChannel` từ `queue.findExistingByFilename(...)` (chỉ gắn cho các dòng có trùng).
   - Ở `preload/index.ts`: dùng `webUtils.getPathForFile(file)` nhận `File` từ renderer (hoặc kiểm tra `file instanceof File`) và gọi `ipcRenderer.invoke('import:previewPath', { filePath, preferredChannelId })`.
   - Ở `import:save`: dùng `findDuplicateChannelRows` kiểm tra trước khi `queue.add(...)`; nếu vẫn chọn kênh đang trùng video và `!request.acceptWarnings`, ném lỗi `'Cần xác nhận đăng lại video đã có trên kênh.'`.

3. **Giao diện `ImportPage` (`app/src/renderer/src/pages/ImportPage.tsx` & `App.tsx`):**
   - **Auto-loại bỏ kênh trùng (Phương án A):**
     - Với dòng mới tải từ preview chưa có `overrides[row.rowNumber]`, tập kênh chọn mặc định là `defaults.filter((id) => !row.existingByChannel?.[id])`.
     - Ngay khi người dùng đổi `defaults`, vẫn tự lọc bỏ kênh trùng trên những dòng chưa chỉnh tay (`overrides`).
     - Nếu người dùng mở dropdown từng dòng và cố ý thêm lại kênh có trong `row.existingByChannel`, `overrides[row.rowNumber]` ghi nhận lựa chọn thủ công → cột **Kiểm tra** hiện cảnh báo màu vàng (vd: `Video đã từng có trên: Page A (Đã đăng)`), đồng thời xuất hiện banner/checkbox cảnh báo chung yêu cầu tick **Chấp nhận cảnh báo video, nội dung & đăng lại kênh trùng** (khớp pattern hiện tại với nhãn `Chấp nhận cảnh báo...` để không phá test hiện có).
     - Trên cột **Kênh đăng**, hiển thị tag nhỏ/hint cho các kênh mặc định đã bị loại tự động (vd: `Đã bỏ qua: Page A (Đã đăng)`), và hiển thị dòng tóm tắt số kênh trùng đã tự bỏ qua trên thanh chân trang nếu > 0.
   - **Vùng kéo-thả `.xlsx`:**
     - Ngay trong Bước 1, bổ sung vùng kéo-thả hỗ trợ kéo file `.xlsx` từ Windows Explorer (`onDragOver`, `onDragLeave`, `onDrop`).
     - Kiểm tra chỉ nhận đúng 1 file kết thúc bằng `.xlsx` (nếu thả nhiều file hoặc sai định dạng → hiển thị thông báo lỗi rõ ràng tiếng Việt, không gọi IPC).

---

### Phần B — `handle-tt`: Thao tác hàng loạt & Đổi thứ tự trên `Hàng đợi`

1. **Logic `ImportQueue` (`app/src/main/import/importQueue.ts`):**
   - `cancelBulk(ids: number[]): { cancelledIds: number[]; skippedCount: number }`:
     - Trong 1 transaction, chỉ hủy các bài đang ở tập `{ 'scheduled', 'retry_wait', 'review', 'comment_failed', 'comment_review' }` (bỏ qua bài đang chạy / `completed` / `cancelled`).
     - Ghi 1 sự kiện audit tóm tắt (`Hủy hàng loạt N mục trong hàng đợi`).
   - `requeueReviewBulk(ids: number[], now = new Date()): { requeuedIds: number[]; skippedCount: number }`:
     - Trong 1 transaction, tái sử dụng quy tắc của `requeueReviewItem`: chỉ xếp lại các bài `state === 'review' && remotePostId === null`, đẩy tuần tự vào các slot rảnh tiếp theo của từng kênh (giữ `occupied` cập nhật liên tục để không đè slot nhau).
     - Ghi audit cho từng kênh / tóm tắt thao tác.
   - `reorderChannelItem(id: number, direction: 'up' | 'down'): QueueItem[]`:
     - Yêu cầu bài `id` đang ở `state === 'scheduled' && !locked`.
     - Lấy danh sách bài `state === 'scheduled' && !locked` của cùng `channelId` sắp theo `scheduledAt ASC, id ASC`.
     - Tìm phần tử lân cận (`index - 1` nếu `up`, `index + 1` nếu `down`); nếu đã ở đầu/cuối thì trả về luôn không báo lỗi.
     - Hoán đổi `scheduledAt` của 2 phần tử qua biến tạm `swap:${id}` trong 1 transaction + ghi audit.
   - `shuffleChannelQueue(channelId: string, randomFn = Math.random): number`:
     - Lấy tất cả bài `state === 'scheduled' && !locked` của `channelId` sắp theo `scheduledAt ASC, id ASC`. Nếu `< 2` bài thì trả về `0`.
     - Trộn mảng `slots = items.map(i => i.scheduledAt)` bằng Fisher-Yates dùng `randomFn` (nếu kết quả trùng hệt thứ tự ban đầu với `>= 2` phần tử và do `randomFn` tạo, giữ hàm `randomFn` thuần cho unit test).
     - Cập nhật bằng pass tạm `swap:${item.id}` rồi gán slot mới trong 1 transaction + ghi 1 sự kiện audit (`Trộn thứ tự N bài chờ đăng`).

2. **IPC, Preload & UI (`registerImport.ts`, `preload/index.ts`, `importTypes.ts`, `App.tsx`, `QueuePage.tsx`):**
   - Mở thêm 4 kênh IPC: `import:cancelBulk`, `import:requeueReviewBulk`, `import:reorderChannelItem`, `import:shuffleChannelQueue` với Zod validation chặt chẽ.
   - Trên `QueuePage`:
     - Reset `selectedRowKeys` khi đổi `selectedChannelId` hoặc `activeTab`.
     - Hiển thị `rowSelection` ở tab `waiting` và tab `issues` (vô hiệu checkbox với các dòng đang `publishing` / `comment_pending` / `commenting` ở tab `waiting` nếu không thể hủy, hoặc bật cho phép tích và lọc ở server). Cụ thể để đơn giản & rõ với người dùng: vô hiệu hóa checkbox khi `state` là `publishing`/`comment_pending`/`commenting`.
     - Thanh công cụ chọn nhiều dòng phía trên bảng:
       - Hiện `"Đã chọn N mục"`.
       - Tab `waiting`: nút **Hủy đã chọn** (kèm `Popconfirm`).
       - Tab `issues`: nút **Xếp lại lịch đã chọn** (mô tả rõ chỉ xếp lại bài chưa có ID trên nền tảng) và **Hủy đã chọn** (`Popconfirm`).
     - Khi đang chọn **1 kênh cụ thể** (`selectedChannel !== null`) ở tab `waiting`:
       - Ở header hoặc thanh công cụ bảng: nút **Trộn thứ tự** (chỉ bật khi có `>= 2` bài `scheduled` chưa khóa, kèm `Popconfirm` ghi rõ *"Giữ nguyên các bài Đặt tay"*).
       - Trong cột `Thao tác`: thêm cặp nút nhỏ **↑** / **↓** cạnh nút **Chi tiết** cho các bài `scheduled` chưa khóa (bài `scheduled` đầu tiên disable **↑**, bài `scheduled` cuối cùng disable **↓**, bài `locked` hoặc `retry_wait`/`publishing` ẩn hoặc disable).

---

### Phần C — `batch-download`: Mẫu nội dung & Lọc thời lượng khi xuất Excel (`ExportTemplate`)

1. **Model & Storage (`D:\Tiep\My\batch-download\app\models.py`, `storage.py`):**
   - Thêm Pydantic model:
     ```python
     class ExportTemplate(BaseModel):
         default_comment: str = ""
         description_suffix: str = ""
         extra_tags: str = ""
         max_duration_seconds: int | None = Field(default=None, ge=1, le=86400)
     ```
   - `AppSettings` thêm `export_template: ExportTemplate = Field(default_factory=ExportTemplate)`.
   - `ChannelMetadata` thêm `export_template: ExportTemplate | None = None`.

2. **Xuất Excel (`D:\Tiep\My\batch-download\app\excel_exporter.py`):**
   - Thêm hàm `resolve_export_template(channel_template: ExportTemplate | None, default_template: ExportTemplate | None) -> ExportTemplate`: ưu tiên `channel_template` nếu khác `None`, ngược lại dùng `default_template` (hoặc `ExportTemplate()`).
   - Cập nhật `is_ready_mp4(rec, max_duration_seconds: int | None = None)` (hoặc helper lọc tương đương giữ tham số mặc định `None` để tương thích các test cũ):
     - Ngoài kiểm tra `.mp4` đã tải, nếu `max_duration_seconds is not None` và `rec.duration is not None` và `rec.duration > max_duration_seconds`, video đó bị loại khỏi sheet `Videos` và đưa sang sheet `Skipped`.
     - `_skip_reason(rec, max_duration_seconds)` trả về `f"Vượt thời lượng tối đa ({rec.duration}s > {max_duration_seconds}s)"`.
   - Áp dụng `ExportTemplate` vào `build_handle_tt_fields(rec, template: ExportTemplate | None = None)`:
     - `extra_tags`: gộp vào sau tag trích từ video, khử trùng lặp không phân biệt hoa thường, bỏ `#` đầu, qua `_fit_youtube_tags` (giữ ≤ 500 ký tự, lọc `<`/`>`).
     - `description_suffix`: nếu có giá trị sau `strip()`, nối vào cuối `description` (cách `\n\n` nếu `description` đã có chữ). Lưu ý: nếu ban đầu toàn bộ nội dung ngắn ≤ 100 ký tự đã nằm ở `title` và `description` đang rỗng, suffix vẫn đi vào `description` mà không làm `title` bị ngắn/cắt sai.
     - `default_comment`: điền trực tiếp vào cột `comment` của sheet `Videos` cho mỗi dòng sẵn sàng.
   - `export_channel_excel(channel_dir, metadata, default_template=None)`: tự tính `effective_template = resolve_export_template(metadata.export_template, default_template)` và áp dụng đồng bộ.

3. **Bảo toàn template & API (`ytdlp_service.py`, `api.py`):**
   - Trong `YtDlpService._persist_and_export`: giữ nguyên `export_template=existing_meta.export_template if existing_meta is not None else None` khi tạo `ChannelMetadata` mới, và truyền `load_settings(self._settings_root_or_output_dir)` (đọc `settings.json` từ thư mục output hiện tại) làm `default_template` vào `export_channel_excel`. Lưu ý kiểm tra đúng đường dẫn thư mục chứa `settings.json` mà `api.py` và `YtDlpService` đang dùng.
   - Trong `api.py`:
     - `POST /api/channels/{channel_key}/export-excel` đọc `default_template = load_settings(base_output_dir).export_template` truyền vào `export_channel_excel`.
     - Thêm endpoint `PUT /api/channels/{channel_key}/export-template`:
       - Nhận payload `ExportTemplate | None` (hoặc wrapper `{ "export_template": ExportTemplate | null }`) — dùng wrapper rõ ràng `ChannelExportTemplateUpdate(export_template: ExportTemplate | None = None)` để `null` xóa ghi đè riêng của kênh (quay về mẫu mặc định chung).
       - Cập nhật `meta.export_template`, lưu nguyên tử vào `metadata.json`.
       - Thử chạy `export_channel_excel(channel_dir, updated_meta, default_template=load_settings(base_output_dir).export_template)`.
       - Nếu thành công: trả `{ "metadata": updated_meta, "excel_path": str(xlsx_path), "excel_locked_message": None }`.
       - Nếu gặp `ExcelLockedError`: vẫn trả HTTP 200 `{ "metadata": updated_meta, "excel_path": None, "excel_locked_message": ... }` để không mất cấu hình đã lưu và UI báo cảnh báo mở khóa file Excel.

4. **Frontend & Tài liệu (`batch-download/frontend/src/...`, `README.md`):**
   - `types.ts` & `api.ts`: thêm `ExportTemplate`, `export_template` trên `AppSettings` và `ChannelMetadata`, hàm `updateChannelExportTemplate`.
   - `NewJobTab.tsx`: bổ sung phần **Mẫu xuất Excel mặc định** (`Comment mặc định`, `Hậu tố mô tả`, `Tag bổ sung`, `Thời lượng tối đa (giây)`) nằm trong nhóm cấu hình mặc định cùng nút **Lưu mặc định**.
   - `ChannelsTab.tsx`:
     - Hiện tóm tắt ngắn bên dưới header kênh: đang dùng **Mẫu riêng của kênh** hoặc **Mẫu mặc định chung**.
     - Nút **Mẫu xuất Excel** mở `Modal` cấu hình 4 trường cho kênh đang chọn, có 2 nút chính: **Lưu & Xuất lại Excel** và **Dùng lại mẫu mặc định chung** (khi kênh đang có `export_template !== null`).
   - Cập nhật `D:\Tiep\My\batch-download\README.md` mô tả đầy đủ định dạng 5 cột sheet `Videos`, sheet `Skipped`, và tính năng mẫu nội dung / lọc thời lượng.
