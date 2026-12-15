# Handle TT — Thiết kế Giai đoạn 2: Quản lý đa tài khoản, độ bền lịch đăng & App Shell

Date: 2026-12-15

Status: Proposed for review

Builds on: `docs/superpowers/specs/2026-09-12-social-media-affiliate-manager-design.md`

---

## 1. Mục tiêu và lý do (Intent & Why)

Bản MVP (Giai đoạn 1) đã chứng minh luồng chạy local-only trên Windows: nhập Excel 3 cột, xếp lịch theo giờ Việt Nam, đăng Reel kèm bình luận affiliate lên Facebook Page và Instagram Professional, chạy khay hệ thống và khởi động cùng Windows.

Giai đoạn 2 mở rộng **Handle TT** từ một màn hình đơn dùng cho một kết nối sang công cụ vận hành bền bỉ hằng ngày với **nhiều tài khoản Facebook/Meta độc lập** và **nhiều Page/Instagram**, giải quyết 3 nhu cầu thực tế:

1. **Mỗi tài khoản Meta hoạt động độc lập:** Hỗ trợ cả trường hợp mỗi tài khoản Facebook dùng một `META_APP_ID` / `META_CONFIG_ID` riêng hoàn toàn lẫn trường hợp dùng lại cấu hình Meta App có sẵn, không cần phải chỉnh file `.env` thủ công.
2. **Mỗi Page cùng nền tảng có bộ nội dung riêng:** Tránh rủi ro đẩy nhầm video của Page 1 sang Page 2 khi nhập Excel, trong khi vẫn hỗ trợ đăng chéo cặp `Facebook Page ↔ Instagram Professional` liên kết cùng thương hiệu khi người dùng chọn.
3. **Vận hành ổn định khi mở rộng nhiều kênh:** Tự thử lại an toàn với lỗi tạm thời và bình luận, cô lập lỗi token theo tài khoản, giới hạn lượt upload đồng thời khi nhiều Page trùng khung giờ, ghi nhật ký cục bộ và tổ chức lại giao diện theo kiến trúc **Desktop App Shell + Master-Detail**.

---

## 2. Phạm vi (Goals, Non-Goals, Anti-Goals)

### Goals
- Quản lý nhiều kết nối tài khoản Meta (`meta_connections`), mỗi kết nối lưu riêng `appId`, `configId`, `graphVersion`, thông tin `/me` (`metaUserId`, tên tài khoản), quyền được cấp/từ chối và trạng thái sức khỏe.
- Quản lý kênh phân cấp theo tài khoản với công tắc bật/tắt quản lý (`enabled`), liên kết cặp `FB Page ↔ IG` (`linkedPageId`), lịch riêng kèm ngày nghỉ/khoảng tạm dừng, sao chép lịch hàng loạt và nhớ thư mục nhập gần nhất theo từng kênh (`lastImportDir`).
- Luồng nhập Excel an toàn cho đa Page: bỏ mặc định tự tick tất cả kênh, hỗ trợ nhập đúng ngữ cảnh từ kênh đang xem, cảnh báo xác nhận khi chọn từ 2 kênh cùng nền tảng trở lên cho một dòng, cảnh báo link không bấm trực tiếp trong bình luận Instagram.
- Phân loại lỗi Graph API có cấu trúc (`MetaApiError`), tự retry theo backoff 1 → 5 → 15 phút (tôn trọng `Retry-After`) cho lỗi tạm thời rõ ràng và bình luận, cô lập lỗi token `#190` theo tài khoản, giới hạn 2–3 lượt upload đồng thời toàn app, xử lý đúng wake-from-sleep, và lưu `audit_events` cục bộ đã che token.
- Quản lý bài chờ: sửa `caption`/`comment` bài `scheduled`, mở khóa (`unlock`) giờ đặt thủ công, xếp lại lịch bài `review` sau khi người dùng đã kiểm tra không trùng trên Meta.
- Tái cấu trúc UI sang Desktop App Shell 5 màn hình (`Tổng quan`, `Hàng đợi & Lịch`, `Nhập Excel`, `Nhật ký`, `Tài khoản & Cài đặt`) với Top Status Bar, Left Navigation Rail, Master-Detail Channel Switcher và Slide-over Drawers trên nền Ant Design 6 + `@ant-design/icons`, sẵn sàng cắm FullCalendar và dnd-kit ở Giai đoạn 3.

### Non-Goals
- FullCalendar month/week drag-and-drop và dnd-kit kéo-thả sắp xếp thứ tự hàng đợi (để ở Giai đoạn 3).
- Cloud backend, đồng bộ đa máy, hay lưu trữ media trên cloud.
- Chỉnh sửa, cắt ghép, nén video hay AI tạo caption/comment.
- Playwright E2E harness hoàn chỉnh (để ở Giai đoạn 3).
- Thay đổi hợp đồng file Excel 3 cột (`video_filename`, `caption`, `comment`).

### Anti-Goals
- **Không đăng trùng Reel:** Tuyệt đối không tự retry khi lỗi mơ hồ (timeout/mất mạng) xảy ra ngay lúc xác nhận xuất bản (`finish` FB / `media_publish` IG).
- **Không đẩy nhầm nội dung giữa các Page:** Không tự tick sẵn toàn bộ các Page cùng nền tảng khi người dùng nhập Excel.
- **Không làm hỏng dữ liệu nâng cấp:** Nâng cấp SQLite từ `import-queue.sqlite` Giai đoạn 1 phải giữ nguyên toàn bộ kênh, token mã hóa và hàng đợi cũ.
- **Không lọt thông tin nhạy cảm:** Không lưu token, mã xác thực hoặc header `Authorization` vào `audit_events`, thông báo lỗi UI hay log.

---

## 3. Ràng buộc kỹ thuật (Constraints)

- **Nền tảng & Stack:** Windows desktop local-only dùng Electron 39 (tích hợp Node 22 `node:sqlite`), React 19, TypeScript, Ant Design 6, `@ant-design/icons`, ExcelJS, Zod.
- **Ranh giới bảo mật:** Renderer chạy trong sandbox (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`); mọi IPC đều đi qua preload bridge hẹp và validate bằng Zod ở main process.
- **Kho lưu token:** Credential từng kênh tiếp tục mã hóa qua Electron `safeStorage` (Windows DPAPI).
- **OAuth Desktop:** Dùng Facebook Login for Business (`config_id`, `response_type=token`, redirect `https://localhost:42813/oauth/callback`) trên `BrowserWindow` có `partition: meta-oauth-<uuid>` tạm riêng biệt — **không cần `META_APP_SECRET`**, đăng nhập nhiều tài khoản Facebook liên tiếp không bị dính session.
- **Hợp đồng Excel:** Giữ nguyên 3 cột bắt buộc (`video_filename`, `caption`, `comment`) và kiểm tra containment trong thư mục video gốc.

---

## 4. Các phương án đã cân nhắc (Approaches)

### Phương án 1 (Đã chọn) — Khung Multi-Account + Độ bền Scheduler + App Shell 5 màn hình theo 4 lát cắt dọc
Triển khai trọn bộ dữ liệu đa tài khoản, độ bền scheduler và kiến trúc UI mới trong Giai đoạn 2, chia thành 4 lát cắt nối tiếp nhau (Database & Multi-Account Auth → Scheduler Resilience & Audit Log → Queue Management, Holidays & Safe Import → App Shell 5 màn hình). Mỗi lát cắt đều có unit tests và build xanh độc lập.
- *Ưu điểm:* Không phải viết lại UI hai lần; ngay từ đầu mọi tính năng mới (đa tài khoản, nhật ký, sửa bài, ngày nghỉ, nhập đúng Page) đều có vị trí tự nhiên và gọn gàng.
- *Đánh đổi:* Quy mô Giai đoạn 2 lớn hơn bản vá đơn lẻ, cần giữ kỷ luật chia lát cắt và verify từng bước.

### Phương án 2 (Không chọn) — Nhồi Backend + Multi-Account lên UI 1 trang cũ rồi tách App Shell ở đợt sau
Giữ nguyên `App.tsx` hiện tại và chèn thêm danh sách tài khoản, form cấu hình App ID, nhật ký, sửa bài, ngày nghỉ bằng modal/card nối tiếp, sau đó mới tái cấu trúc UI.
- *Lý do loại:* Nhồi quá nhiều chức năng khác tần suất lên một trang duy nhất làm người dùng khó thao tác khi có từ 2 Page trở lên, đồng thời tốn công viết UI hai lần.

---

## 5. Thiết kế chi tiết (Detailed Design)

### 5.1 Schema SQLite & Migration tương thích ngược

Mở rộng database hiện tại (`import-queue.sqlite`) qua migration idempotent trong `ImportQueue` constructor:

1. **Bảng mới `meta_connections`:**
   - `id TEXT PRIMARY KEY` (định dạng `meta:<metaUserId>`, hoặc `legacy:default` cho dữ liệu nâng cấp từ Giai đoạn 1).
   - `metaUserId TEXT NOT NULL`
   - `name TEXT NOT NULL` (tên hiển thị từ `/me`)
   - `appId TEXT NOT NULL`
   - `configId TEXT NOT NULL`
   - `graphVersion TEXT NOT NULL`
   - `status TEXT NOT NULL` (`'active' | 'reconnect_required' | 'disconnected'`)
   - `lastError TEXT`
   - `grantedScopes TEXT NOT NULL DEFAULT '[]'` (JSON array)
   - `declinedScopes TEXT NOT NULL DEFAULT '[]'` (JSON array)
   - `connectedAt TEXT NOT NULL`
   - `updatedAt TEXT NOT NULL`

2. **Mở rộng `import_channels`:**
   - Giữ khóa chính `id` (`facebook:<pageId>` / `instagram:<igId>`) để **một Page dù có quyền ở nhiều tài khoản Facebook vẫn chỉ tồn tại 1 kênh và 1 hàng đợi duy nhất** (không tạo 2 lịch chạy song song).
   - Thêm cột:
     - `connectionId TEXT REFERENCES meta_connections(id)`
     - `enabled INTEGER NOT NULL DEFAULT 1`
     - `linkedPageId TEXT` (chỉ có ở kênh `instagram`, lưu `<pageId>` của Page Facebook liên kết để gợi ý ghép cặp khi nhập Excel)
     - `lastImportDir TEXT` (thư mục Excel/video gần nhất của riêng kênh này)

3. **Mở rộng `channel_schedules`:**
   - Giữ `weekdays` (JSON `number[]`), `times` (JSON `HH:mm[]`), `paused` (`0 | 1` — cờ tạm dừng thủ công của người dùng).
   - Thêm cột:
     - `excludedDates TEXT NOT NULL DEFAULT '[]'` (JSON `YYYY-MM-DD[]` theo giờ Việt Nam)
     - `pausedRanges TEXT NOT NULL DEFAULT '[]'` (JSON `{ startDate: string; endDate: string }[]` theo `YYYY-MM-DD` giờ Việt Nam, tính cả 2 đầu `startDate <= date <= endDate`)

4. **Mở rộng `import_queue`:**
   - Mở rộng tập `QueueState` thêm `'retry_wait'`:
     `'scheduled' | 'publishing' | 'retry_wait' | 'comment_pending' | 'commenting' | 'completed' | 'comment_failed' | 'review' | 'comment_review' | 'cancelled'`
   - Thêm cột:
     - `retryCount INTEGER NOT NULL DEFAULT 0`
     - `nextRetryAt TEXT` (ISO UTC timestamp; NULL nếu không chờ retry)
     - `retryStage TEXT` (`'publish' | 'comment' | null`)

5. **Bảng mới `audit_events`:**
   - `id INTEGER PRIMARY KEY`
   - `createdAt TEXT NOT NULL`
   - `level TEXT NOT NULL` (`'info' | 'warning' | 'error'`)
   - `category TEXT NOT NULL` (`'auth' | 'import' | 'schedule' | 'publish' | 'comment' | 'system'`)
   - `connectionId TEXT`
   - `channelId TEXT`
   - `queueItemId INTEGER`
   - `summary TEXT NOT NULL`
   - `detail TEXT` (đã ẩn toàn bộ access token/secret)
   - Index `audit_events_created_idx ON audit_events(createdAt DESC, id DESC)`; tự động cắt giữ tối đa **2.000 bản ghi mới nhất** khi ghi mới.

6. **Bảng mới `app_settings`:**
   - `key TEXT PRIMARY KEY`, `value TEXT NOT NULL`
   - Các khóa mặc định: `defaultMetaAppId`, `defaultMetaConfigId`, `defaultMetaGraphVersion` (mặc định `'v26.0'`, tự seed từ `process.env` nếu DB chưa có), `maxConcurrentUploads` (mặc định `'2'`, hợp lệ `'1'..'5'`).

7. **Migration dữ liệu Giai đoạn 1:**
   - Nếu bảng `import_channels` đã có kênh nhưng `connectionId IS NULL`, tự tạo 1 bản ghi `meta_connections` với `id = 'legacy:default'`, `name = 'Kết nối Meta hiện tại'`, `status = 'active'` (lấy `appId`/`configId`/`graphVersion` từ `process.env` hoặc giá trị rỗng), và gắn tất cả kênh cũ vào `legacy:default`.
   - Toàn bộ `channel_credentials`, `channel_schedules`, và `import_queue` cũ giữ nguyên không mất dữ liệu.

---

### 5.2 Quản lý nhiều tài khoản Meta & kênh

1. **Chuẩn bị cấu hình Meta App:**
   - Người dùng có thể lưu bộ cấu hình mặc định trong `app_settings` ngay trên UI (và chỉnh sửa trực tiếp khi thêm tài khoản).
   - Khi nhấn **Thêm tài khoản Meta**, UI mở biểu mẫu gọn gồm `App ID`, `Config ID`, `Graph Version` — cho phép chọn nhanh **"Dùng cấu hình mặc định"** (nếu dùng chung 1 Meta App) hoặc **"Nhập App ID / Config ID riêng cho tài khoản này"** (nếu tách Meta App theo từng nick Facebook).

2. **Luồng kết nối & nhận diện tài khoản (`MetaAuthService.connect()`):**
   - Bổ sung gọi `/me?fields=id,name` cùng lúc với `/me/permissions` và `/me/accounts`.
   - Sinh `connectionId = meta:<metaUserId>`.
   - Thực thi OAuth qua cửa sổ `BrowserWindow` với `partition: meta-oauth-<uuid>` để đăng nhập nhiều tài khoản liên tiếp mà không phải đăng xuất nick trước.
   - Sau khi lấy danh sách Page + IG:
     - Với kênh mới: lưu vào `import_channels` với `enabled = 1`, gắn `connectionId` và `linkedPageId` (với IG).
     - Với kênh đã có từ lần kết nối trước của cùng tài khoản: cập nhật tên và `channel_credentials`, **giữ nguyên `enabled` và `lastImportDir`**.
     - **Nếu Page/IG đã tồn tại dưới tài khoản khác** (2 tài khoản cùng cầm quyền 1 Page): cập nhật `connectionId` và `channel_credentials` sang tài khoản vừa kết nối để giữ nguyên 1 hàng đợi duy nhất và trả về thông báo rõ ràng trong UI.
   - Ngay trong bước hoàn tất kết nối, hiển thị danh sách Page/IG tìm thấy để người dùng tick bật/tắt kênh nào muốn quản lý (`setChannelEnabled`), tránh làm loãng danh sách khi 1 tài khoản cầm nhiều Page phụ.

3. **Tách bạch lỗi tài khoản (`reconnect_required`) và tạm dừng thủ công (`paused`):**
   - `channel_schedules.paused` chỉ thuộc quyền bật/tắt thủ công của người dùng.
   - Khi tài khoản gặp lỗi `#190` / HTTP 401, hệ thống chỉ đặt `meta_connections.status = 'reconnect_required'` (kèm `lastError`).
   - Câu truy vấn `due(now)` và `claim()` bỏ qua mọi kênh có `enabled = 0` hoặc thuộc kết nối `status <> 'active'`.
   - Khi người dùng bấm **Kết nối lại** riêng cho tài khoản đó (dùng đúng `appId`, `configId`, `graphVersion` đã lưu của chính tài khoản đó), trạng thái trở về `'active'`, các kênh không bị người dùng tự tạm dừng sẽ hoạt động lại ngay và chạy `rescheduleMissed` cho các kênh đó.

4. **Ngắt kết nối tài khoản (`disconnectConnection(id)`):**
   - Xóa `channel_credentials` của mọi kênh thuộc `connectionId`, cập nhật `meta_connections.status = 'disconnected'`, vẫn giữ hàng đợi và nhật ký để không mất lịch sử.

---

### 5.3 Phân loại lỗi, Auto-Retry an toàn, Concurrency & Audit Log

1. **Chuẩn hóa `MetaApiError` trong `GraphClient`:**
   - Thay vì ném `Error` chuỗi thuần, `GraphClient` ném `MetaApiError` đã che token gồm:
     `statusCode`, `graphCode`, `graphSubcode`, `errorType`, `isTransient`, `retryAfterSec`, `endpoint`, `message`.
   - Đọc thêm header `Retry-After` (nếu là số giây hợp lệ) khi nhận HTTP 429 hoặc 5xx.

2. **Bảng phân loại lỗi & hành vi của `Scheduler`:**

   | Nhóm lỗi | Điều kiện nhận diện | Hành động với bản ghi | Thông báo & Nhật ký |
   |---|---|---|---|
   | `auth_expired` | `graphCode === 190` hoặc `statusCode === 401` | Giữ `scheduled` / `comment_pending` (hoặc đưa về từ claim lỗi), đặt `meta_connections.status = 'reconnect_required'` | Thông báo Windows chỉ đích danh tài khoản cần kết nối lại; ghi `audit_events` (`error`) |
   | `missing_media` | File video không tồn tại / không đọc được | Đưa về `review`, `retryCount = 0` | Thông báo `missing_video`; ghi `audit_events` (`error`) |
   | `ambiguous_publish` | Timeout / lỗi mạng không có HTTP response xảy ra ngay ở bước `finish` (FB) hoặc `media_publish` (IG) | **Tuyệt đối không auto-retry**; đưa về `review` (giữ URL container IG trong `error` nếu có để bấm kiểm tra phiên) | Thông báo `publication_failed`; ghi `audit_events` (`warning`) |
   | `transient` | HTTP 429, 5xx, `isTransient === true`, rate-limit code (`4`, `17`, `32`, `613`), hoặc lỗi mạng ở bước bình luận / trước bước xuất bản Reel | Nếu `retryCount < 3`: chuyển `retry_wait`, `retryCount + 1`, đặt `nextRetryAt = now + max(backoffMs, retryAfterSec * 1000)` với backoff `[1 phút, 5 phút, 15 phút]`. Nếu đã đủ 3 lần: publish → `review`, comment → `comment_failed` | Ghi `audit_events` (`warning` khi lên lịch retry, `error` khi hết lượt và bắn thông báo Windows) |
   | `permanent` | HTTP 400 (sai định dạng/nội dung), IG container `ERROR`/`EXPIRED`, lỗi khác không thuộc nhóm trên | Không auto-retry; publish → `review`, comment → `comment_failed` | Thông báo Windows + ghi `audit_events` (`error`) |

3. **Kiểm soát đồng thời & xử lý Wake-from-Sleep cho nhiều Page:**
   - **Giới hạn upload đồng thời (`maxConcurrentUploads`, mặc định 2, cấu hình 1–5):**
     - Một kênh tối đa 1 tác vụ chạy tại một thời điểm (bài cùng kênh không chạy đè nhau).
     - Khi nhiều kênh cùng đến giờ (ví dụ 10 Page cùng đặt lịch `19:00`), scheduler chỉ nhận tối đa `maxConcurrentUploads` lượt trong một vòng, luân phiên công bằng giữa các kênh/tài khoản (theo `scheduledAt ASC`, xen vòng `channelId` / `connectionId`) để tránh nghẽn băng thông và timeout hàng loạt.
     - Các bài `comment_pending` nhẹ (chỉ 1 HTTP POST nhỏ) có thể chạy cùng luồng hoặc ưu tiên sau claim mà không làm tắc upload video.
   - **Tránh dời nhầm bài đang xếp hàng upload thành "lỡ giờ":**
     - Không chạy `rescheduleMissed` vô điều kiện trên mỗi tick 5 giây đối với bài đang xếp hàng chờ đến lượt upload trong khi app vẫn đang bật liên tục.
     - Chỉ chạy `rescheduleMissed(now)` khi:
       1. Khởi động app (`Scheduler.start()`),
       2. Người dùng bật lại Tự động đăng, kết nối lại tài khoản Meta, hoặc bỏ tạm dừng kênh,
       3. Hệ điều hành vừa thức dậy sau chế độ ngủ (`powerMonitor.on('resume')` hoặc khoảng cách thời gian giữa 2 lần tick > 2 phút).
     - Như vậy, nếu 10 kênh cùng có lịch `19:00` và `maxConcurrentUploads = 2`, các kênh từ thứ 3 trở đi vẫn giữ nguyên slot `19:00` và lần lượt chạy tiếp trong vài phút ngay khi 2 kênh đầu upload xong.

4. **Khôi phục khi khởi động lại (`recoverInterrupted`):**
   - Giữ nguyên nguyên tắc an toàn: bài đang kẹt ở `publishing` chuyển về `review` (không tự đăng lại); bài đang kẹt ở `commenting` chuyển về `comment_review`.
   - Bài đang ở `retry_wait` có `retryStage = 'comment'` hoặc `'publish'` tiếp tục được claim lại đúng bước khi `now >= nextRetryAt` (không reset trạng thái về `review`).
   - Ghi nhận sự kiện khôi phục vào `audit_events`.

---

### 5.4 Quản lý bài chờ, Lịch nâng cao & Nhập Excel an toàn

1. **Chỉnh sửa và điều khiển bài chờ:**
   - `updateScheduledItem(id, { caption, comment })`: chỉ cho phép khi `state === 'scheduled'`; validate `caption` bắt buộc và ≤ 2.200 ký tự.
   - `unlockScheduledItem(id)`: gỡ `locked = 0` cho bài `scheduled` rồi chạy `reflowChannel` chỉ trên kênh đó để bài tự xếp lại vào khung giờ tự động.
   - `requeueReviewItem(id)`: chỉ cho phép khi `state === 'review'` và `remotePostId IS NULL` (sau khi người dùng xác nhận trên Meta chưa có bài); đặt `state = 'scheduled'`, `error = null`, `retryCount = 0`, `nextRetryAt = null`, `retryStage = null`, `locked = 0`, gán vào `nextSlot` tương lai kế tiếp của kênh đó.

2. **Ngày nghỉ, khoảng tạm dừng & Áp dụng lịch hàng loạt:**
   - `nextSlot(afterMs, occupied, schedule)` bỏ qua ngày nằm trong `excludedDates` và ngày nằm trong bất kỳ khoảng `{ startDate, endDate }` nào của `pausedRanges` (theo ngày `YYYY-MM-DD` múi giờ Việt Nam `UTC+07`).
   - Để tránh lặp vô tận nếu người dùng chọn cấu hình chặn hết mọi ngày trong tương lai, giới hạn tìm kiếm tối đa 730 ngày (2 năm) và báo lỗi rõ ràng khi cấu hình không có ngày khả dụng.
   - `applyChannelScheduleBulk(settings, channelIds)`: cập nhật lịch (`weekdays`, `times`, `excludedDates`, `pausedRanges`, giữ nguyên hoặc cập nhật `paused` theo tùy chọn) cho danh sách kênh được chọn trong 1 SQLite transaction và reflow độc lập từng kênh.

3. **Luồng Nhập Excel an toàn cho nhiều Page:**
   - Mỗi kênh lưu `lastImportDir`; khi bấm **Chọn file Excel và thư mục video** trong ngữ cảnh kênh đang chọn, `dialog.showOpenDialog` truyền `defaultPath: lastImportDir` (nếu thư mục còn tồn tại) và lưu lại đường dẫn thư mục sau khi import thành công.
   - **Không tự tick tất cả kênh làm mặc định:** Nếu vào màn hình `Nhập Excel` chung và có nhiều hơn 1 kênh đang bật, mặc định không chọn sẵn tất cả (chỉ tự chọn nếu hệ thống chỉ có đúng 1 kênh đang bật). Nếu người dùng mở từ nút **`+ Nhập Excel cho kênh này`** trên 1 kênh cụ thể, màn hình Nhập chọn sẵn đúng kênh đó (và hiện nút 1-click **"Thêm IG/FB liên kết"** nếu kênh đó có cặp `linkedPageId` tương ứng).
   - **Cảnh báo chống đẩy nhầm giữa các Page:**
     - Nếu bất kỳ dòng nào trong bảng preview chọn từ **2 kênh Facebook trở lên** hoặc **2 kênh Instagram trở lên**, hiển thị cảnh báo rõ ràng trước khi bấm `Xác nhận xếp lịch` (yêu cầu tick xác nhận nếu thật sự muốn đăng giống nhau trên nhiều Page cùng nền tảng).
     - Nếu bất kỳ dòng hợp lệ nào có bình luận chứa URL (`https?://` hoặc `www.`) và có chọn kênh Instagram, hiển thị cảnh báo đặc thù: *Instagram không hỗ trợ bấm trực tiếp liên kết trong bình luận; nội dung bình luận vẫn được đăng nguyên văn*.

---

### 5.5 Kiến trúc giao diện Desktop App Shell 5 màn hình

Tái cấu trúc renderer (`app/src/renderer/src/`) từ một trang `App.tsx` thành kiến trúc **App Shell 2 tầng** trên nền Ant Design 6 + `@ant-design/icons`, bỏ toàn bộ file CSS template thừa (`main.css`, `base.css`, `electron.svg`, `wavy-lines.svg`).

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│ Handle TT   ● Tự động đăng: ĐANG CHẠY [Tạm dừng]   ⚠ 2 cần xử lý    [+ Nhập] │ ← Top Status Bar (48px)
├──────────────┬────────────────────────────────────────────────────────────────┤
│              │                                                                │
│  Tổng quan   │  Không gian làm việc chính (theo mục được chọn ở Left Rail)    │
│  Hàng đợi ◉  │                                                                │
│  Nhập Excel  │  (Hàng đợi & Lịch dùng Master-Detail 2 cột;                    │
│  Nhật ký     │   Chi tiết bài & Cài đặt lịch dùng Slide-over Drawer)          │
│  ──────────  │                                                                │
│  Tài khoản   │                                                                │
│  & Cài đặt   │                                                                │
└──────────────┴────────────────────────────────────────────────────────────────┘
```

1. **Top Status Bar (48px cố định):**
   - Tên app `Handle TT` · trạng thái Tự động đăng toàn cục + nút bật/tắt nhanh · pill đếm số mục cần xử lý (`review`, `comment_failed`, `comment_review`, tài khoản `reconnect_required`) bấm vào nhảy thẳng tới bộ lọc lỗi · nút `+ Nhập Excel`.

2. **Left Navigation Rail (~200px, có thể thu gọn):**
   - `Tổng quan` · `Hàng đợi & Lịch` (kèm badge số cần xử lý) · `Nhập Excel` · `Nhật ký` · ngăn cách · `Tài khoản & Cài đặt`.

3. **Chi tiết 5 màn hình:**
   - **Màn hình 1 — `Tổng quan`:**
     - 4 chỉ số vận hành (`tabular-nums`): Tổng bài đang chờ, Kênh đang hoạt động / tổng kênh, Mục cần xử lý, Lịch đăng kế tiếp gần nhất.
     - Bảng **Sức khỏe từng kênh**: tên kênh + nền tảng (icon + nhãn FB/IG), Tài khoản Meta chủ quản, trạng thái (Đang chạy / Tạm dừng / Cần kết nối lại), số bài chờ, **ngày dự kiến cạn hàng đợi** (tính từ slot cuối cùng của kênh), lỗi nổi bật (nếu có) và nút nhanh (`Xem hàng đợi`, `Nhập Excel cho kênh`, `Kết nối lại`).
   - **Màn hình 2 — `Hàng đợi & Lịch` (Master-Detail 2 cột):**
     - **Cột trái (Channel Switcher, ~270px):** Ô tìm kiếm tức thì theo tên Page/IG, bộ lọc nhanh (`Tất cả`, `FB`, `IG`, `Có lỗi`), danh sách kênh đang bật (`enabled = 1`) gom nhóm theo **Tài khoản Meta**, hiển thị badge số bài chờ và icon trạng thái (`⚠` / `⏸`). Chọn mục `Tất cả kênh` hoặc 1 kênh cụ thể.
     - **Cột phải (Workspace của kênh đang chọn):**
       - Header kênh: tên, tài khoản chủ quản, ước tính hết hàng đợi, nút `+ Nhập Excel cho kênh này`, `Lịch & Ngày nghỉ`, bật/tắt `Tạm dừng kênh`.
       - Tab trạng thái: `Chờ đăng` (gồm `scheduled`, `publishing`, `retry_wait`, `comment_pending`, `commenting`) · `Cần xử lý` (`review`, `comment_failed`, `comment_review`) · `Hoàn tất` · `Đã hủy`.
       - Bảng mật độ gọn (`tabular-nums`), hiển thị: Giờ dự kiến (kèm nhãn `Đặt tay` nếu `locked`), Video, Tóm tắt caption, Trạng thái (kèm lần retry & thời điểm thử lại nếu `retry_wait`), nút `Chi tiết`.
     - **Slide-over Drawer 1 — Chi tiết & Sửa bài:** Xem đầy đủ video path, caption, comment; sửa `caption`/`comment` (khi `scheduled`); dời giờ thủ công hoặc `Mở khóa về lịch tự động`; nút `Hủy bài`, `Thử lại bình luận`, `Kiểm tra phiên Instagram`, `Xếp lại lịch` (cho `review` chưa có `remotePostId`); hiển thị mã lỗi kỹ thuật đã che token và 5 sự kiện nhật ký gần nhất của chính bài này.
     - **Slide-over Drawer 2 — Cài đặt lịch & Ngày nghỉ kênh:** Ngày chạy trong tuần, khung giờ đăng, ngày nghỉ (`excludedDates`), khoảng ngày tạm dừng (`pausedRanges`), công tắc tạm dừng kênh, và tùy chọn **"Áp dụng lịch này cho nhiều kênh khác..."**.
   - **Màn hình 3 — `Nhập Excel` (Import Studio toàn chiều ngang):**
     - Bộ chọn kênh đích hỗ trợ nhiều Page (ô tìm kiếm, lọc theo tài khoản/nền tảng, nút chọn cặp FB+IG liên kết, không tự chọn tất cả kênh).
     - Chọn file Excel + thư mục video (ghi nhớ thư mục theo kênh chính đang chọn).
     - Bảng preview toàn chiều ngang với cột lỗi/cảnh báo 9:16 + cảnh báo link Instagram + cảnh báo chọn ≥2 kênh cùng nền tảng + chấp nhận cảnh báo trước khi xếp lịch.
   - **Màn hình 4 — `Nhật ký`:**
     - Bảng `audit_events` phân trang/lọc theo Tài khoản Meta, Kênh, Mức độ (`Tất cả`, `Cảnh báo & Lỗi`, `Lỗi`) và Danh mục (`Xác thực`, `Đăng bài`, `Bình luận`, `Lịch`).
   - **Màn hình 5 — `Tài khoản & Cài đặt`:**
     - **Cấu hình Meta App mặc định:** `App ID`, `Config ID`, `Graph Version` + nút `Lưu cấu hình`.
     - **Tài khoản Meta đã kết nối:** danh sách từng tài khoản với tên Facebook, `App ID` đang dùng, trạng thái token, quyền đã cấp/bị từ chối, nút `Thêm tài khoản Meta`, `Kết nối lại`, `Ngắt kết nối`, và danh sách Page/IG đi kèm có switch `Bật/Tắt quản lý`.
     - **Vận hành & Windows:** Số lượt upload đồng thời tối đa (`1–5`, mặc định `2`), giữ trong khay hệ thống khi đóng cửa sổ, khởi động cùng Windows, thông báo trên máy.

4. **Quy chuẩn thị giác & Accessibility:**
   - Màu nhấn duy nhất `#1f5c52` (bão hòa thấp); nền canvas `#f5f7f6`, bề mặt `#ffffff`, viền mảnh `#e3e8e6`.
   - Font `Segoe UI Variable, Segoe UI, sans-serif`; `font-variant-numeric: tabular-nums` cho toàn bộ giờ, ngày, đếm bài và đếm retry.
   - Phân biệt Facebook và Instagram bằng icon nền tảng (`FacebookFilled`, `InstagramOutlined`) + nhãn văn bản rõ ràng, không chỉ dựa vào màu.
   - Màn hình rỗng (empty state) luôn có hướng dẫn và nút CTA dẫn thẳng sang bước cần làm.

---

## 6. Lộ trình triển khai đề xuất (4 lát cắt dọc)

| Lát cắt | Phạm vi chính | Kiểm chứng |
|---|---|---|
| **Slice 2.1 — SQLite Multi-Account & Auth** | Migration `meta_connections`, `app_settings`, mở rộng `import_channels`; `/me` trong `MetaAuthService`; lưu Meta App config trên UI; thêm/kết nối lại/ngắt kết nối nhiều tài khoản; bật/tắt kênh và migration từ DB Giai đoạn 1 | Unit tests migration, multi-account auth, isolation giữa 2 tài khoản + typecheck + lint |
| **Slice 2.2 — Scheduler Resilience & Audit Log** | `MetaApiError`, bảng phân loại lỗi, backoff 1/5/15 phút (`retry_wait`), cô lập `#190` theo tài khoản không ghi đè `paused`, `maxConcurrentUploads`, wake-from-sleep handling, `audit_events` | Unit tests fake clock retry/backoff, `#190` isolation, concurrency cap, wake-from-sleep, audit redaction |
| **Slice 2.3 — Queue Control, Holidays & Safe Import** | `updateScheduledItem`, `unlockScheduledItem`, `requeueReviewItem`, `excludedDates` + `pausedRanges`, `applyChannelScheduleBulk`, `lastImportDir`, cảnh báo link IG & chọn ≥2 kênh cùng nền tảng | Unit tests slot exclusion, bulk schedule, queue item editing, import warning rules |
| **Slice 2.4 — Desktop App Shell 5 màn hình** | Top Status Bar, Left Rail, 5 màn hình, Master-Detail Channel Switcher, Slide-over Drawers, dọn CSS cũ, cập nhật preload/shared types | Unit tests renderer (`@testing-library/react`) cho điều hướng, import an toàn, drawer sửa bài, multi-account settings + build + `build:win` |

Sau khi tài liệu thiết kế này được duyệt, bước tiếp theo là chuyển sang lập kế hoạch triển khai chi tiết (`writing-plans`) cho 4 lát cắt trên.
