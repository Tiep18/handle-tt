# Handle TT — Thiết kế Giai đoạn 3: YouTube Shorts & Kiến trúc Đa Nền Tảng

Date: 2026-12-16

Status: Approved

Builds on: `docs/superpowers/specs/2026-12-15-multi-account-operations-design.md`

---

## 1. Mục tiêu và lý do (Intent & Why)

Bản Giai đoạn 2 đã hoàn thiện Handle TT thành ứng dụng desktop Windows chạy cục bộ (`local-only`) quản lý **nhiều tài khoản Meta** (`Facebook Page` và `Instagram Professional`) trên nền tảng kiến trúc **Desktop App Shell 5 màn hình + Master-Detail**.

Giai đoạn 3 mở rộng Handle TT theo hai trụ cột chính:

1. **Triển khai chính thức YouTube Shorts:** Tích hợp YouTube Data API v3 (`videos.insert` resumable upload + `commentThreads.insert`) qua Google OAuth 2.0 + PKCE trên trình duyệt hệ thống. Ứng dụng vẫn giữ nguyên mô hình **thuần cục bộ (local-only)** — tải video `.mp4` thẳng từ ổ cứng máy người dùng, hỗ trợ nhiều tài khoản Google / nhiều kênh YouTube (kể cả Brand Account), cô lập lỗi xác thực theo từng tài khoản và tự thử lại an toàn.
2. **Thống nhất cấu trúc nội dung 5 cột đa nền tảng (`video_filename`, `title`, `description`, `tag`, `comment`):** Tách rõ tiêu đề, mô tả và thẻ tag thay vì dồn tất cả vào 1 cột `caption`. YouTube dùng trực tiếp từng trường theo chuẩn API; Facebook Reels và Instagram Reels tự động ghép sạch `title + description + #tag` khi đăng và khi xem trước; đồng thời vẫn giữ khả năng đọc ngược các file Excel 3 cột cũ (`video_filename`, `caption`, `comment`) để không làm gián đoạn quy trình đang chạy.

Kiến trúc được tổng quát hóa theo **Phương án A (Chuẩn hóa Đa Nền Tảng `Multi-Provider`)**: biến lớp kết nối, điều phối đăng bài, phân loại lỗi và giao diện thành khung chung cho `meta` và `youtube`, tạo nền tảng sạch để tiếp tục cắm thêm TikTok, Threads hoặc Pinterest ở các giai đoạn sau.

---

## 2. Phạm vi (Goals, Non-Goals, Anti-Goals)

### Goals
- Tổng quát hóa lớp kết nối tài khoản (`platform_connections`) hỗ trợ `provider: 'meta' | 'youtube'`, migrate idempotent từ `meta_connections` cũ mà không mất bất kỳ kênh, lịch, hàng đợi hay token nào.
- Kết nối nhiều tài khoản/kênh YouTube qua Google OAuth 2.0 Authorization Code + PKCE (`S256`) dùng trình duyệt hệ thống (`shell.openExternal`) và local loopback server (`http://127.0.0.1:<port>/oauth/callback`), lưu `refresh_token`, `access_token` và `clientSecret` được mã hóa bằng Windows `safeStorage`.
- Đăng tải YouTube Shorts bằng giao thức **YouTube Resumable Upload** theo chunk 8 MiB và đăng bình luận đầu tiên bằng `commentThreads.insert`, kèm cài đặt mặc định theo từng kênh YouTube (`privacyStatus`: `public | unlisted | private`, mặc định `public`; `madeForKids`: mặc định `false`).
- Thống nhất mô hình nội dung 4 trường (`title`, `description`, `tags`, `comment`) trong SQLite, Excel import (5 cột chuẩn + tương thích ngược 3 cột cũ), `QueueItemDrawer`, và bộ kiểm tra/ghép nội dung dùng chung (`src/shared/contentFormat.ts`).
- Tách tầng điều phối đăng bài (`publishDispatcher`) phân tuyến theo nền tảng tới `metaPublisher` hoặc `youtubePublisher`; mở rộng `errorClassifier` hiểu lỗi Google/YouTube (`401 / invalid_grant` cô lập tài khoản, `403 quotaExceeded` dừng đúng lúc không spam retry, `429 / 5xx / network` tự thử lại 1/5/15 phút, lỗi mơ hồ ở chunk cuối → `review` chống trùng video).
- Cập nhật giao diện App Shell 5 màn hình (`PlatformBadge`, `AccountsSettingsPage`, `QueuePage`, `QueueItemDrawer`, `ChannelScheduleDrawer`, `ImportPage`, `OverviewPage`, `AuditLogPage`) để vận hành đồng nhất cả Facebook, Instagram và YouTube.

### Non-Goals
- Tích hợp TikTok, Threads, Pinterest, X (Twitter) hay LinkedIn trong đợt này.
- Upload ảnh bìa tùy chỉnh (`thumbnails.set`), chọn playlist, danh mục YouTube (`categoryId` khác mặc định `22 - People & Blogs`), hoặc gắn `relatedVideo`.
- Dùng hẹn giờ native `status.publishAt` của YouTube Studio (giữ nguyên local scheduler thống nhất giờ Việt Nam `UTC+07` cho mọi nền tảng để dễ kiểm soát ngày nghỉ, tạm dừng và giới hạn upload đồng thời).
- Kéo thả FullCalendar / dnd-kit.
- Tự động tạo hoặc cấu hình Google Cloud Project thay người dùng.

### Anti-Goals
- **Không lưu hoặc lộ bí mật dạng plain text:** `Google Client Secret`, `access_token`, `refresh_token` tuyệt đối không được lưu ở `app_settings` dạng text thường, không ghi vào `audit_events`, không trả nguyên văn xuống renderer qua IPC.
- **Không đăng trùng YouTube Shorts:** Lỗi timeout hoặc đứt mạng xảy ra ngay tại chunk upload cuối cùng (khi toàn bộ byte đã gửi tới YouTube) phải phân loại `ambiguous_publish` → đưa về `review`, tuyệt đối không tự retry.
- **Không spam API khi hết quota ngày YouTube:** Lỗi `quotaExceeded` / `dailyLimitExceeded` / `uploadLimitExceeded` phải phân loại `permanent` (thông báo rõ hết hạn mức trong ngày và đưa bài sang `review`), không đưa vào vòng lặp retry 1/5/15 phút.
- **Không làm hỏng dữ liệu Meta hiện có:** Toàn bộ bảng `meta_connections`, `import_channels`, `channel_credentials`, `channel_schedules`, `import_queue` đang chạy ở Giai đoạn 2 phải tiếp tục hoạt động bình thường sau nâng cấp.

---

## 3. Ràng buộc kỹ thuật (Constraints)

- **Stack công nghệ:** Electron 39 (Node 22 tích hợp `node:sqlite`), React 19, TypeScript, Ant Design 6, `@ant-design/icons`, ExcelJS, Zod, Windows `safeStorage`.
- **Google OAuth trên Desktop App:**
  - Google chặn đăng nhập OAuth trong embedded `BrowserWindow`, do đó **bắt buộc dùng trình duyệt mặc định của hệ thống (`shell.openExternal`)** kết hợp local loopback server `http://127.0.0.1:<port>/oauth/callback` (sử dụng port ngẫu nhiên `0` để tránh đụng cổng).
  - Dù đã dùng PKCE (`S256`), endpoint `https://oauth2.googleapis.com/token` đối với OAuth Client loại *Desktop app* **vẫn yêu cầu gửi kèm `client_secret`** cùng `client_id` và `code_verifier`.
  - Nếu Google Cloud Project của người dùng vẫn ở trạng thái **Testing** (chưa publish lên *In Production*), `refresh_token` sẽ hết hạn sau **7 ngày** (khi hết hạn, app sẽ tự cô lập kết nối sang `Cần kết nối lại`).
- **Giới hạn YouTube Data API v3:**
  - `snippet.title`: bắt buộc, 1–100 ký tự.
  - `snippet.description`: tối đa 5.000 ký tự.
  - `snippet.tags`: danh sách chuỗi, không chứa `<` hoặc `>`, tổng độ dài theo luật YouTube tối đa 500 ký tự (mỗi tag có dấu cách được tính như có dấu ngoặc kép bao quanh khi cộng độ dài: `tag.includes(' ') ? tag.length + 2 : tag.length`, cộng thêm dấu phẩy ngăn cách giữa các tag).
  - `videos.insert`: mặc định 100 lượt/ngày (bucket riêng); `commentThreads.insert`: 50 units/lần trong pool 10.000 units/ngày.
  - Trên YouTube Shorts, liên kết URL trong mô tả và bình luận không thể bấm trực tiếp (hiển thị dạng văn bản thường).
- **Giới hạn Meta Reels (giữ nguyên):**
  - Caption sau khi ghép (`title` + `description` + `#tag`) phải có nội dung và tối đa **2.200 ký tự** cho cả Facebook Reels và Instagram Reels.

---

## 4. Các phương án đã cân nhắc (Approaches)

### Phương án A (Đã chọn) — Chuẩn hóa kiến trúc Đa Nền Tảng (`Multi-Provider`)
Mở rộng trực tiếp lõi dữ liệu và điều phối hiện có (`meta_connections` → `platform_connections` có cột `provider`, `Channel.platform` mở rộng `'youtube'`, `publishDispatcher` phân tuyến tới `metaPublisher` / `youtubePublisher`, `contentFormat.ts` thống nhất 4 trường nội dung) để Meta và YouTube dùng chung cùng một xương sống vận hành.
- *Ưu điểm:* Nhật ký, cô lập lỗi xác thực, giới hạn upload đồng thời, lịch đăng/ngày nghỉ và UI 5 màn hình hoạt động đồng nhất; sau này thêm TikTok/Threads/Pinterest chỉ cần bổ sung adapter và luồng OAuth tương ứng.
- *Đánh đổi:* Cần migration SQLite cẩn thận từ `meta_connections` và cập nhật hợp đồng IPC/UI dùng `PlatformConnectionSummary` thay cho tên riêng của Meta.

### Phương án B (Không chọn) — Ghép module YouTube song song (`youtube_connections` riêng)
Giữ nguyên bảng `meta_connections` và IPC Meta cũ; tạo song song `youtube_connections`, `youtube_channels` và các kênh IPC riêng rồi gộp thủ công ở Scheduler và Renderer.
- *Lý do loại:* Nhân đôi logic quản lý trạng thái kết nối, audit log, reconnect và lọc kênh ở UI; nhanh chóng trở nên cồng kềnh khi có từ 3 nền tảng trở lên.

---

## 5. Thiết kế chi tiết (Detailed Design)

### 5.1 Schema SQLite & Migration tương thích ngược (`ImportQueue`)

Mọi thay đổi schema được thực hiện trong `ImportQueue` constructor bên trong transaction idempotent (`src/main/import/importQueue.ts`):

1. **Chuyển đổi `meta_connections` → `platform_connections`:**
   - Nếu DB đã có bảng `meta_connections` và chưa có `platform_connections`:
     - Chạy `ALTER TABLE meta_connections RENAME TO platform_connections` (trong SQLite ≥ 3.25 của Node 22, khóa ngoại `import_channels.connectionId REFERENCES ...` tự động trỏ sang `platform_connections(id)`).
   - Nếu DB tạo mới hoàn toàn (chưa có cả hai): tạo trực tiếp bảng `platform_connections`.
   - Chuẩn hóa cột trong `platform_connections`:
     - `id TEXT PRIMARY KEY` (Meta: `meta:<metaUserId>` hoặc `legacy:default`; YouTube: `youtube:<youtubeChannelId>`)
     - `provider TEXT NOT NULL DEFAULT 'meta'` (`'meta' | 'youtube'`)
     - `externalAccountId TEXT NOT NULL` (nếu tồn tại cột cũ `metaUserId` mà chưa có `externalAccountId`, chạy `ALTER TABLE platform_connections RENAME COLUMN metaUserId TO externalAccountId`)
     - `name TEXT NOT NULL`
     - `appId TEXT NOT NULL` (Meta lưu `App ID`; YouTube lưu `Google Client ID`)
     - `configId TEXT NOT NULL` (Meta lưu `Config ID`; YouTube lưu `''`)
     - `graphVersion TEXT NOT NULL` (Meta lưu `v26.0`; YouTube lưu `'v3'`)
     - `status TEXT NOT NULL` (`'active' | 'reconnect_required' | 'disconnected'`)
     - `lastError TEXT`
     - `grantedScopes TEXT NOT NULL DEFAULT '[]'`
     - `declinedScopes TEXT NOT NULL DEFAULT '[]'`
     - `connectedAt TEXT NOT NULL`
     - `updatedAt TEXT NOT NULL`
   - Định nghĩa shared type `PlatformConnectionSummary` (thay cho `MetaConnectionSummary`, có `provider: 'meta' | 'youtube'` và `externalAccountId: string`). Để giảm rủi ro đứt gãy code nội bộ trong quá trình chuyển đổi, `legacy:default` được backfill vào `platform_connections` với `provider = 'meta'`.

2. **Mở rộng `import_channels`:**
   - `platform`: mở rộng miền giá trị thành `'facebook' | 'instagram' | 'youtube'`.
   - Thêm cột cài đặt riêng cho kênh YouTube qua `addMissingColumns`:
     - `youtubePrivacy TEXT NOT NULL DEFAULT 'public'` (`'public' | 'unlisted' | 'private'`)
     - `youtubeMadeForKids INTEGER NOT NULL DEFAULT 0` (`0 | 1`)
   - Giá trị `id` kênh YouTube: `youtube:<youtubeChannelId>`. `linkedPageId` luôn là `NULL` với YouTube.

3. **Mở rộng `import_queue` cho mô hình nội dung 4 trường:**
   - Thêm cột qua `addMissingColumns`:
     - `title TEXT NOT NULL DEFAULT ''`
     - `description TEXT NOT NULL DEFAULT ''`
     - `tags TEXT NOT NULL DEFAULT ''` (lưu chuỗi JSON array đã chuẩn hóa, ví dụ `'["review","shorts"]'`, hoặc chuỗi rỗng `'[]'` — thống nhất lưu **JSON array string** để parse chính xác tuyệt đối, không bị nhầm dấu phẩy)
   - **Backfill dữ liệu cũ (chạy một lần khi cột `description` vừa được thêm vào bảng `import_queue`):**
     - `UPDATE import_queue SET description = caption, tags = '[]' WHERE description = '' AND caption <> ''`
   - **Quy tắc đồng bộ `caption` (tương thích ngược):**
     - Mọi thao tác ghi mới hoặc cập nhật item (`enqueue`, `updateScheduledItem`) đều lưu `title`, `description`, `tags` (JSON string) **và** tự động cập nhật cột `caption = composeMetaCaption({ title, description, tags }) || title || description` để giữ nguyên 100% các truy vấn hoặc hiển thị đọc trường `caption` cũ.

4. **Bảng mới `app_secrets` & Mở rộng `app_settings`:**
   - Tạo bảng mới:
     ```sql
     CREATE TABLE IF NOT EXISTS app_secrets (
       key TEXT PRIMARY KEY,
       encrypted BLOB NOT NULL
     );
     ```
   - Dùng `app_secrets` để lưu:
     - `defaultYoutubeClientSecret`: Client Secret mặc định của Google OAuth (tuyệt đối không lưu secret vào `app_settings`).
     - `youtubeClientSecret:<connectionId>`: `[Quyết định thiết kế]` Lưu riêng Client Secret đã mã hóa của từng kết nối YouTube (tương đương cách Meta giữ `appId` + `configId` trên bảng kết nối). Khi người dùng bấm **Ngắt kết nối (`disconnectConnection`)**, hệ thống vẫn xóa toàn bộ `channel_credentials` (`accessToken` + `refreshToken` — tức xóa hoàn toàn quyền đăng bài khỏi máy), nhưng giữ lại cấu hình OAuth App (`appId` trên `platform_connections` và `youtubeClientSecret:<connectionId>` trong `app_secrets`) để thao tác **Kết nối lại (`reconnectConnection`)** hoạt động chỉ với 1 lần bấm kể cả khi kết nối đó dùng Google OAuth Client riêng hoặc khi cấu hình mặc định toàn app đã đổi.
   - Trong `app_settings` bổ sung khóa `defaultYoutubeClientId` (hỗ trợ seed một lần từ `process.env.YOUTUBE_CLIENT_ID`, và tương tự seed `defaultYoutubeClientSecret` vào `app_secrets` từ `process.env.YOUTUBE_CLIENT_SECRET` nếu chưa có và `canStoreCredentials()` cho phép).
   - `AppSettings` trả xuống renderer gồm:
     - `defaultMetaAppId: string`
     - `defaultMetaConfigId: string`
     - `defaultMetaGraphVersion: string`
     - `defaultYoutubeClientId: string`
     - `hasDefaultYoutubeClientSecret: boolean` *(chỉ báo boolean, không bao giờ gửi chuỗi secret gốc xuống renderer)*
     - `maxConcurrentUploads: number`

5. **Payload mã hóa trong `channel_credentials`:**
   - Giữ nguyên khả năng giải mã payload Meta cũ chưa có trường `provider` (coi như `'meta'`).
   - Chuẩn hóa thành discriminated union qua Zod:
     - **Meta:** `{ provider?: 'meta', graphVersion: string, pageToken: string, userToken: string }`
     - **YouTube:** `{ provider: 'youtube', clientId: string, clientSecret: string, accessToken: string, refreshToken: string, expiresAt: string }`
   - Trong `connectYoutubeAccount` / `reconnectConnection`: lưu credential cho `youtube:<channelId>`. Khi refresh `access_token` thành công trong lúc chạy scheduler, cập nhật lại bản ghi `channel_credentials` đã mã hóa ngay lập tức.

---

### 5.2 Mô hình nội dung thống nhất & Nhập Excel (`src/shared/contentFormat.ts`, `readImport.ts`)

Tách logic chuẩn hóa và kiểm tra nội dung thành module thuần chạy chung ở cả `main` và `renderer` (`src/shared/contentFormat.ts`):

1. **Hợp đồng file Excel (`readImport.ts`):**
   - **Định dạng chuẩn 5 cột (trang tính đầu tiên, không phân biệt hoa/thường ở tiêu đề cột):**
     `video_filename`, `title`, `description`, `tag`, `comment`
     - `video_filename`: bắt buộc, tên file `.mp4` nằm trực tiếp trong thư mục video đã chọn (kiểm tra symlink/traversal + header `ftyp` như hiện tại).
     - `title`, `description`: cho phép 1 trong 2 hoặc cả 2 có nội dung (kiểm tra chi tiết theo nền tảng đích khi preview/save — xem mục 3 bên dưới).
     - `tag`: tùy chọn (có thể để trống).
     - `comment`: tùy chọn (có thể để trống).
   - **Tương thích ngược định dạng 3 cột cũ:**
     `video_filename`, `caption`, `comment`
     - Khi trang tính có đúng bộ header 3 cột này (và **không** chứa `title`/`description`/`tag`): tự động chuyển thành `{ title: '', description: caption, tags: [], comment, legacyFormat: true }`.
   - **Từ chối file sai cấu trúc:** Nếu trộn lẫn `caption` với `title`/`description`/`tag`, hoặc thiếu cột bắt buộc của cả 2 định dạng → báo lỗi rõ ràng ngay khi chọn file.

2. **Chuẩn hóa Tag & Ghép nội dung Meta:**
   - `parseTags(raw: string): string[]`:
     - Nếu chuỗi có dấu `,`: tách theo dấu `,`.
     - Nếu chuỗi không có dấu `,` nhưng có ký tự `#`: tách theo khoảng trắng (`\s+`).
     - Nếu không có dấu `,` và không có `#`: giữ cả cụm (trim) làm 1 tag nếu không rỗng.
     - Với mỗi phần tử: loại bỏ mọi dấu `#` ở đầu, `trim()`, gộp nhiều khoảng trắng liên tiếp thành 1 dấu cách, loại bỏ phần tử rỗng và loại trùng không phân biệt hoa/thường (giữ nguyên thứ tự xuất hiện đầu tiên).
   - `toHashtag(tag: string): string`:
     - Chuẩn hóa cụm tag thành hashtag hợp lệ cho Facebook/Instagram: loại bỏ khoảng trắng và ký tự dấu câu không hợp lệ nhưng **giữ nguyên chữ cái Unicode (bao gồm tiếng Việt có dấu), chữ số và dấu `_`** (`[\p{L}\p{N}_]`), thêm tiền tố `#`. Nếu sau khi lọc rỗng thì bỏ qua. Ví dụ: `"Gia dụng thông minh"` → `#Giadungthongminh` (hoặc giữ nguyên từ nối).
   - `composeMetaCaption({ title, description, tags }): string`:
     - Ghép `[title.trim(), description.trim(), hashtagsLine].filter(Boolean).join('\n\n')`, trong đó `hashtagsLine` là các `#tag` nối bằng 1 dấu cách.

3. **Kiểm tra hợp lệ theo nền tảng đích (tại `readImport`, `ImportPage`, `importQueue.save`, `QueueItemDrawer`):**
   - **Quy tắc chung tại lúc đọc Excel (`readImport.ts`):**
     - Kiểm tra video hợp lệ (`videoPath`), không cho phép tất cả (`title`, `description`, `tags`) cùng rỗng (`row.error`).
     - Với file 5 cột mà `title.length > 100`, hoặc `description.length > 5000`, hoặc `tags` vượt chuẩn ký tự YouTube → **chưa chặn cứng ngay lúc đọc file nếu có thể dùng cho Meta**, mà đưa vào hàm `validateRowForPlatforms(row, platforms)` để hiển thị lỗi chính xác theo các kênh người dùng đang chọn! *(Riêng trường hợp cả 3 nền tảng đều vượt giới hạn — ví dụ tổng nội dung rỗng — thì gán `row.error` ngay).*
   - **Với Facebook / Instagram:**
     - `composeMetaCaption(...)` phải khác rỗng và **≤ 2.200 ký tự**.
   - **Với YouTube Shorts:**
     - `resolveYoutubeMetadata({ title, description, tags, legacyFormat })`:
       - Nếu `title.trim()` có nội dung: dùng trực tiếp, yêu cầu **1..100 ký tự**.
       - Nếu là **file 3 cột cũ (`legacyFormat === true`)** và `title` rỗng: tự trích dòng đầu tiên không rỗng trong `description`, cắt gọn ở mức tối đa 100 ký tự để điền `title` và đánh dấu cảnh báo *"Đã tự trích tiêu đề từ dòng đầu caption (file 3 cột cũ)"* để người dùng thấy rõ trên bảng Preview trước khi bấm xác nhận.
       - Nếu là **file 5 cột chuẩn** mà `title.trim()` rỗng khi chọn kênh YouTube: báo lỗi ngay *"Kênh YouTube yêu cầu có Tiêu đề (title, tối đa 100 ký tự)."*
       - `description.length <= 5000`.
       - Mỗi tag không chứa `<` hoặc `>`, và tổng độ dài tag theo quy tắc YouTube (`youtubeTagsCharLength(tags)`) **≤ 500 ký tự**.

4. **Cảnh báo thông minh khi nhập Excel (`src/shared/importWarnings.ts`):**
   - **Cảnh báo chọn nhiều kênh cùng nền tảng:** Mở rộng hàm `findSamePlatformMultiChannelRows` hỗ trợ cả 3 nền tảng (`facebook`, `instagram`, `youtube`). Bất kỳ dòng hợp lệ nào chọn ≥ 2 kênh thuộc cùng 1 nền tảng đều bật cảnh báo và khóa nút **Xác nhận xếp lịch** cho tới khi người dùng tick ô xác nhận.
   - **Cảnh báo liên kết URL không bấm được:**
     - Nếu dòng chọn kênh `instagram` và `comment` chứa URL → cảnh báo link trong bình luận Instagram không bấm trực tiếp được.
     - Nếu dòng chọn kênh `youtube` và `comment` hoặc `description` chứa URL → cảnh báo trên YouTube Shorts link trong bình luận/mô tả hiển thị dạng văn bản thường, không bấm trực tiếp được (nội dung vẫn đăng bình thường).

---

### 5.3 Google OAuth Desktop & Quản lý kết nối YouTube (`src/main/youtube/`)

1. **Nâng cấp loopback server (`src/main/meta/oauthServer.ts`):**
   - Tái sử dụng `startOAuthCallbackServer` cho phép truyền `redirectUri = 'http://127.0.0.1:0/oauth/callback'`.
   - Khi `server.listen(0, '127.0.0.1')` hoàn tất, lấy `address().port` thực tế để trả về `callbackUrl = 'http://127.0.0.1:<port>/oauth/callback'` trước khi mở trình duyệt.
   - Giữ nguyên kiểm tra `state` chống CSRF và timeout 5 phút.

2. **Luồng Google OAuth 2.0 + PKCE (`src/main/youtube/youtubeOAuth.ts`):**
   - Tạo `codeVerifier` (64 bytes ngẫu nhiên `base64url`) và `codeChallenge = base64url(sha256(codeVerifier))` (`code_challenge_method=S256`), cùng `state` từ `createOAuthState()`.
   - Mở URL `https://accounts.google.com/o/oauth2/v2/auth` bằng `shell.openExternal` (có thể inject callback opener trong unit test) với tham số:
     - `client_id`
     - `redirect_uri`: `callbackUrl` từ loopback server
     - `response_type=code`
     - `scope`: `'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl https://www.googleapis.com/auth/youtube.readonly'`
     - `state`
     - `code_challenge`, `code_challenge_method=S256`
     - `access_type=offline`
     - `prompt=consent` *(để luôn nhận được `refresh_token` khi kết nối mới hoặc kết nối lại)*
   - Đổi `code` lấy token bằng `POST https://oauth2.googleapis.com/token` (`application/x-www-form-urlencoded`) gồm:
     `client_id`, `client_secret`, `code`, `code_verifier`, `redirect_uri`, `grant_type=authorization_code`.
   - Tính `expiresAt = new Date(Date.now() + expires_in * 1000).toISOString()`.

3. **Kết nối & Kết nối lại tài khoản YouTube (`src/main/youtube/connectYoutubeAccount.ts`):**
   - Xác định `clientId` & `clientSecret`:
     - Khi **Thêm tài khoản YouTube mới**: dùng cấu hình người dùng nhập trong modal nếu chọn cấu hình riêng, hoặc dùng `defaultYoutubeClientId` + giải mã `defaultYoutubeClientSecret` từ `app_secrets` (với fallback `process.env`). Nếu thiếu 1 trong 2 → ném lỗi hướng dẫn cấu hình Google OAuth Client ID & Client Secret.
     - Khi **Kết nối lại (`reconnectConnection`)**: điều phối theo `connection.provider`. Nếu là `'youtube'`, đọc `clientId` từ `platform_connections.appId` và giải mã `clientSecret` theo thứ tự: (1) từ `channel_credentials` hiện có của kênh, (2) từ `app_secrets` khóa `youtubeClientSecret:<connectionId>`, (3) chỉ fallback sang `defaultYoutubeClientSecret` nếu `connection.appId === settings.defaultYoutubeClientId`. Nếu không tìm thấy secret khớp với `clientId` (ví dụ dữ liệu cũ bị thiếu secret) → ném lỗi rõ ràng hướng dẫn người dùng dùng **+ Thêm tài khoản YouTube** để nhập lại `Client Secret`.
   - Sau khi kết nối hoặc kết nối lại YouTube thành công, luôn ghi/cập nhật khóa `youtubeClientSecret:<connectionId>` vào `app_secrets` đã mã hóa bằng `safeStorage`.
   - Sau khi đổi token thành công, gọi `GET https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true` với `Bearer <accessToken>`:
     - Nếu `items` rỗng → ném lỗi rõ ràng: *"Tài khoản Google này chưa có kênh YouTube. Hãy tạo kênh YouTube trên tài khoản này trước khi kết nối."*
     - Hỗ trợ kết nối cả tài khoản Google thường lẫn Brand Account (kênh YouTube mà người dùng chọn trên màn hình đồng ý của Google là kênh trả về trong `mine=true`; `channelId = items[0].id`, `title = items[0].snippet.title`).
     - Khi đang **Kết nối lại** một `connectionId = youtube:<expectedId>` cụ thể: xác minh `channelId === expectedId`; nếu người dùng đăng nhập nhầm sang kênh Google khác → từ chối cập nhật và báo rõ tên kênh đang yêu cầu kết nối lại (giữ nguyên nguyên tắc an toàn chống ghi đè nhầm tài khoản như Meta).
     - Nếu Google không trả `refresh_token` mới (hiếm gặp dù đã có `prompt=consent`), giữ lại `refreshToken` cũ từ `channel_credentials` hiện có nếu còn hợp lệ; nếu hoàn toàn không có `refresh_token` mới lẫn cũ → báo lỗi yêu cầu thu hồi quyền cũ hoặc cấp quyền offline đầy đủ.
   - Lưu `platform_connections` (`id = youtube:<channelId>`, `provider = 'youtube'`, `status = 'active'`) và `import_channels` (`id = youtube:<channelId>`, `platform = 'youtube'`, giữ nguyên `enabled`, `youtubePrivacy`, `youtubeMadeForKids`, `lastImportDir` nếu kênh đã tồn tại trước đó), mã hóa credential qua `safeStorage`, ghi `audit_events` (`category: 'auth'`), và gọi `onResumeScheduler()` nếu là kết nối lại.

---

### 5.4 YouTube Client, Resumable Upload, Comment & Phân loại lỗi (`src/main/youtube/`, `src/main/scheduler/`)

1. **`YouTubeClient` (`src/main/youtube/youtubeClient.ts`):**
   - Quản lý `YouTubeApiError` có cấu trúc gồm: `statusCode`, `reason` (lấy từ `error.errors[0].reason` hoặc `error` OAuth như `'invalid_grant'`), `isAuthError`, `isQuotaError`, `isTransient`, `retryAfterSec`, `ambiguousPublish`, `endpoint`, `message` (đã che token/secret).
   - Tự động kiểm tra `expiresAt` trước mỗi lần gọi YouTube API (refresh sớm nếu `Date.parse(expiresAt) - Date.now() < 60_000`) hoặc refresh 1 lần khi nhận `401` rồi gọi callback `onTokenRefreshed(nextTokens)` để `youtubePublisher` cập nhật DB ngay lập tức.
   - Nếu endpoint `https://oauth2.googleapis.com/token` trả `invalid_grant` / `400` / `401` → ném `YouTubeApiError` với `isAuthError = true`.

2. **`YouTubeAdapter` (`src/main/youtube/youtubeAdapter.ts`):**
   - **Bước 1 — Khởi tạo phiên Resumable Upload:**
     `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`
     - Headers: `Authorization: Bearer <accessToken>`, `Content-Type: application/json; charset=UTF-8`, `X-Upload-Content-Length: <fileSizeBytes>`, `X-Upload-Content-Type: video/mp4`.
     - Body JSON:
       ```json
       {
         "snippet": {
           "title": "...",
           "description": "...",
           "tags": ["..."],
           "categoryId": "22"
         },
         "status": {
           "privacyStatus": "public",
           "selfDeclaredMadeForKids": false
         }
       }
       ```
       *(Chỉ đính kèm `tags` nếu mảng khác rỗng; đọc `privacyStatus` và `madeForKids` từ cấu hình của kênh).*
     - Đọc header `Location` làm `uploadUrl`.
   - **Bước 2 — Upload file `.mp4` theo chunk (8 MiB = `8 * 1024 * 1024` bytes, chia hết cho 256 KiB):**
     - Đọc từng đoạn từ file handle (`open` + `read`) chứ không nạp toàn bộ file lớn vào RAM.
     - `PUT <uploadUrl>` với `Content-Length`, `Content-Range: bytes <start>-<end>/<total>`.
     - Với các chunk trung gian: Google trả HTTP `308 Resume Incomplete` (chỉ kiểm tra `Range` để tiến tiếp; nếu `308` thiếu/lệch range thì đọc offset đã nhận để resume chunk đúng vị trí).
     - Với **chunk cuối cùng** (`end + 1 === total`):
       - Nếu gặp lỗi mạng/timeout (`AbortError`, `TimeoutError`, `fetch failed`, `ECONNRESET`, `ETIMEDOUT`, không có HTTP response): đánh dấu `ambiguousPublish = true` vì YouTube có thể đã nhận đủ byte và tạo video thành công — chuyển bài sang `review` thay vì auto-retry!
       - Thành công nhận HTTP `200`/`201` kèm `{ id: "<videoId>" }`.
   - **Bước 3 — Bình luận đầu tiên (`publishComment(videoId, text)`):**
     - `POST https://www.googleapis.com/youtube/v3/commentThreads?part=snippet`
     - Body: `{ snippet: { videoId, topLevelComment: { snippet: { textOriginal: text } } } }`.
     - Trả về `remoteCommentId = response.id`.
     - Nếu nhận lỗi `403` với `reason === 'commentsDisabled'` → thông báo rõ *"Video đang tắt bình luận trên YouTube."*

3. **Điều phối `publishDispatcher` & `youtubePublisher` (`src/main/scheduler/`):**
   - Tạo `youtubePublisher(queue, channelId)` kiểm tra kênh bật, kết nối `active`, giải mã credential YouTube qua `safeStorage`, tạo `YouTubeClient` có hook lưu token mới vào `queue.saveCredentials(channelId, encrypted)` mỗi khi refresh token.
   - Tạo `publishDispatcher(queue, channelId)` làm điểm gọi duy nhất cho `Scheduler`:
     - `facebook:*` / `instagram:*` → `metaPublisher(queue, channelId)` (truyền caption đã ghép chuẩn từ `composeMetaCaption` nếu item có `title`/`tags` hoặc dùng `item.caption` đã đồng bộ).
     - `youtube:*` → `youtubePublisher(queue, channelId)` (dùng `resolveYoutubeMetadata` + `channel.youtubePrivacy` / `channel.youtubeMadeForKids`).
   - Giữ nguyên logic `maxConcurrentUploads`, luân phiên công bằng theo `connectionId` (cả Meta và YouTube dùng chung pool upload đồng thời và cơ chế đánh thức sau sleep).

4. **Mở rộng `errorClassifier.ts` cho YouTube:**
   - Nhận diện thêm `YouTubeApiError` song song với `MetaApiError`:
     - `isAuthError === true` hoặc `statusCode === 401` → `auth_expired` (cô lập đúng tài khoản YouTube đó sang `reconnect_required`, hoàn trả bài về `scheduled` / `comment_pending` như Meta).
     - `ambiguousPublish === true` ở bước `publish` → `ambiguous_publish` (vào `review`, tuyệt đối không auto-retry).
     - `statusCode === 403` và `reason` thuộc `['quotaExceeded', 'dailyLimitExceeded', 'uploadLimitExceeded', 'rateLimitExceeded']`:
       - Riêng `quotaExceeded` / `dailyLimitExceeded` / `uploadLimitExceeded` → `permanent` (không auto-retry vì hạn mức chỉ reset sang ngày mới theo giờ PT; ghi rõ thông báo *"Đã chạm hạn mức YouTube API trong ngày. Thử lại sau khi reset quota."*).
       - `rateLimitExceeded` hoặc HTTP `429` hoặc HTTP `5xx` hoặc lỗi transport (không phải `ambiguousPublish`) → `transient` (backoff `1 → 5 → 15 phút`).
     - Các lỗi `400` / `403 commentsDisabled` / vi phạm metadata → `permanent`.

---

### 5.5 Hợp đồng IPC & Giao diện App Shell (`src/shared/importTypes.ts`, `preload`, `renderer`)

1. **Mở rộng `importTypes.ts`, `preload/index.ts`, `registerImport.ts`:**
   - `Channel`:
     - `platform: 'facebook' | 'instagram' | 'youtube'`
     - `youtubePrivacy?: 'public' | 'unlisted' | 'private'` *(mặc định `'public'`)*
     - `youtubeMadeForKids?: boolean` *(mặc định `false`)*
   - `PlatformConnectionSummary`: thay thế `MetaConnectionSummary` (thêm `provider: 'meta' | 'youtube'`, đổi `metaUserId` → `externalAccountId`).
   - `QueueItem`: bổ sung `title: string`, `description: string`, `tags: string[]` bên cạnh `caption: string`, `comment: string`.
   - `ImportRow`: bổ sung `title: string`, `description: string`, `tags: string[]`, `legacyFormat: boolean`.
   - Các IPC mới / cập nhật trong `ImportApi` (validate bằng Zod ở `registerImport.ts`):
     - `connectYoutubeAccount(config?: { clientId: string; clientSecret: string }): Promise<SaveConnectionResult>`
     - `setChannelYoutubeOptions(channelId: string, options: { privacyStatus: 'public' | 'unlisted' | 'private'; madeForKids: boolean }): Promise<Channel>`
     - `updateScheduled(id: number, input: { title: string; description: string; tags: string[]; comment: string }): Promise<QueueItem>`
     - `updateAppSettings(patch: Partial<AppSettings> & { defaultYoutubeClientSecret?: string }): Promise<AppSettings>` *(khi `defaultYoutubeClientSecret` là chuỗi không rỗng thì mã hóa và lưu vào `app_secrets`; để cho phép xóa secret mặc định nếu muốn, hỗ trợ truyền chuỗi rỗng `''` kèm cờ hoặc nhận chuỗi rỗng để xóa `defaultYoutubeClientSecret`)*

2. **Cập nhật 5 màn hình & Thành phần UI:**
   - **`PlatformBadge.tsx`:** Thêm biến thể `youtube` dùng icon `YoutubeFilled` + nhãn `YouTube` (màu đỏ trầm `#b42318` trên nền `#fef3f2`, viền `#fecdca`).
   - **`AccountsSettingsPage.tsx`:**
     - Khối **Cấu hình ứng dụng mặc định** chia 2 nhóm gọn:
       1. *Meta App mặc định:* `App ID`, `Config ID`, `Graph Version`.
       2. *Google / YouTube OAuth mặc định:* `Client ID`, `Client Secret` (`Input.Password`, hiển thị trạng thái *"Đã lưu Client Secret được mã hóa"* nếu `hasDefaultYoutubeClientSecret === true`, chỉ ghi đè khi người dùng nhập giá trị mới hoặc bấm xóa).
     - Nhóm **Tài khoản đã kết nối** hiển thị cả tài khoản Meta và YouTube (có thể tách 2 nút hành động rõ ràng ở đầu mục: **+ Thêm tài khoản Meta** và **+ Thêm tài khoản YouTube**).
     - Modal **Thêm tài khoản YouTube**: chọn **"Dùng cấu hình Google mặc định"** hoặc **"Nhập Client ID / Client Secret riêng cho tài khoản này"**, kèm ghi chú ngắn hướng dẫn rằng Google sẽ mở trình duyệt hệ thống để xác nhận kênh.
     - Thẻ kết nối hiển thị badge nền tảng (`Meta` / `YouTube`), `App ID` hoặc `Client ID` rút gọn an toàn, trạng thái token, nút **Kết nối lại**, **Ngắt kết nối**, và công tắc bật/tắt quản lý cho từng kênh YouTube.
   - **`QueuePage.tsx`:**
     - Thanh lọc nền tảng ở Channel Switcher bổ sung chip **`YT`** cạnh `Tất cả`, `FB`, `IG`, `Có lỗi`.
     - Bảng hàng đợi hiển thị tiêu đề + tóm tắt mô tả (`title` nổi bật trên 1 dòng nếu có, kèm mô tả rút gọn).
   - **`QueueItemDrawer.tsx`:**
     - Cho phép chỉnh sửa 4 trường bài `scheduled`: **Tiêu đề (`title`)**, **Mô tả (`description`)**, **Tag (`tags`, nhập phân cách dấu phẩy)** và **Bình luận đầu tiên (`comment`)**, kèm bộ đếm ký tự trực tiếp (`title / 100` nếu là kênh YouTube, xem trước đoạn caption ghép `#hashtag` và bộ đếm `/ 2.200` nếu là kênh Facebook/Instagram).
     - Nếu bài là YouTube ở trạng thái `review` chưa có `remotePostId`: nút **Xếp lại lịch** hoạt động tương tự Meta sau khi người dùng đã kiểm tra trên YouTube Studio không bị trùng video. (Ẩn nút *Kiểm tra phiên Instagram* với các nền tảng khác IG).
   - **`ChannelScheduleDrawer.tsx`:**
     - Khi mở cho kênh `youtube`, hiển thị thêm khối **Cài đặt đăng YouTube**: Select **Quyền riêng tư mặc định** (`Công khai`, `Không công khai`, `Riêng tư`) và Switch **Nội dung dành cho trẻ em** (`madeForKids`).
   - **`ImportPage.tsx`:**
     - Cập nhật hướng dẫn mẫu 5 cột (`video_filename`, `title`, `description`, `tag`, `comment`) kèm chú thích vẫn hỗ trợ file 3 cột cũ.
     - Bảng preview hiển thị cột **Tiêu đề**, **Mô tả & Tag**, **Bình luận**, và cập nhật động danh sách lỗi/cảnh báo ngay khi người dùng tick chọn/bỏ kênh Facebook, Instagram hoặc YouTube cho từng dòng.
     - Mở rộng cảnh báo trùng nền tảng (từ 2 kênh Facebook, 2 kênh Instagram, hoặc 2 kênh YouTube trên cùng 1 dòng) và cảnh báo link không bấm được cho cả Instagram lẫn YouTube.
   - **`OverviewPage.tsx` & `AuditLogPage.tsx`:**
     - Sử dụng `PlatformBadge` và `PlatformConnectionSummary` để tự động hiển thị sức khỏe kênh YouTube, cảnh báo kết nối lại tài khoản Google và tra cứu nhật ký đăng YouTube/bình luận YouTube theo tài khoản và kênh.

---

### 5.6 Chiến lược kiểm thử (Verification Strategy)

- **Migration & Database (`tests/unit/main/multiAccountStore.test.ts`):**
  - Migration idempotent từ DB Giai đoạn 2 (`meta_connections`, `import_queue` chỉ có `caption`) sang DB Giai đoạn 3 (`platform_connections`, `app_secrets`, cột `title`/`description`/`tags` được backfill đúng, không mất token/lịch cũ).
  - Kiểm tra `app_secrets` lưu encrypted secret và `appSettings()` chỉ trả `hasDefaultYoutubeClientSecret: boolean`.
- **Content Format & Excel Import (`tests/unit/main/contentFormat.test.ts`, `importQueue.test.ts`, `importWarnings.test.ts`):**
  - Đọc file Excel 5 cột chuẩn, file 3 cột cũ (tự trích tiêu đề từ dòng đầu `caption` khi chọn YouTube + báo cảnh báo), từ chối file trộn `caption` và `title`.
  - Chuẩn hóa `parseTags`, `toHashtag` tiếng Việt Unicode, `composeMetaCaption` (≤ 2.200 ký tự), và `resolveYoutubeMetadata` (`title` 100 ký tự, `description` 5.000 ký tự, tổng độ dài tag theo quy tắc dấu ngoặc kép của YouTube ≤ 500 ký tự).
  - Cảnh báo URL trong `description`/`comment` cho YouTube và chọn ≥ 2 kênh YouTube cùng dòng.
- **Google OAuth & YouTube Upload (`tests/unit/youtube/`):**
  - `youtubeOAuth.test.ts`: sinh PKCE `S256`, loopback server chọn port `0`, tham số authorize `access_type=offline`, `prompt=consent`, trao đổi token có `client_secret` + `code_verifier`.
  - `connectYoutubeAccount.test.ts`: kết nối kênh thành công, báo lỗi khi tài khoản chưa có kênh YouTube, kiểm tra đúng `expectedChannelId` khi kết nối lại, giữ lại `refreshToken` nếu phản hồi không cấp mới, che token/secret trong `audit_events`.
  - `youtubeClient.test.ts` & `youtubeAdapter.test.ts`: tự refresh token sắp hết hạn và lưu lại token mới, resumable upload đa chunk (mock `fetch` 308 → 200), phát hiện `ambiguousPublish = true` khi timeout đúng ở chunk cuối, đăng bình luận đầu qua `commentThreads.insert`, xử lý `commentsDisabled`.
- **Scheduler & IPC (`tests/unit/main/errorClassifier.test.ts`, `schedulerResilience.test.ts`, `multiAccountIpc.test.ts`):**
  - Phân loại đúng `YouTubeApiError`: `401/invalid_grant` → cô lập kết nối sang `reconnect_required`, `quotaExceeded` → `permanent` (không retry), `429/5xx` → `transient` (1/5/15 phút), chunk cuối đứt mạng → `ambiguous_publish`.
  - IPC `connectYoutubeAccount`, `setChannelYoutubeOptions`, `updateScheduled` 4 trường, `updateAppSettings` với `defaultYoutubeClientSecret`.
- **Renderer (`tests/unit/renderer/`):**
  - `AccountsSettingsPage.test.tsx`: hiển thị và lưu Google Client ID / Secret mặc định (mask secret), modal thêm tài khoản YouTube.
  - `QueuePage.test.tsx`: chip lọc `YT`, `QueueItemDrawer` sửa 4 trường + bộ đếm YouTube/Meta, `ChannelScheduleDrawer` đổi `youtubePrivacy` & `madeForKids`.
  - `ImportPage.test.tsx`: preview 5 cột và file 3 cột cũ khi chọn kênh YouTube, cảnh báo 2 kênh YouTube & cảnh báo link YouTube.

### 5.7 Những điểm để bộ phận triển khai tự quyết định hợp lý (What's Left to the Builder)

- Các quyết định kỹ thuật đã chốt để giữ nhất quán UX và an toàn dữ liệu:
  - Lưu `youtubeClientSecret:<connectionId>` trong `app_secrets` (mã hóa `safeStorage`) tách biệt khỏi `channel_credentials`, nên `Ngắt kết nối` xóa sạch `accessToken`/`refreshToken` nhưng **Kết nối lại** vẫn chạy 1 lần bấm cho cả kết nối dùng Google OAuth Client riêng.
  - Chuỗi tag trong SQLite `import_queue.tags` lưu dạng JSON array string để không bị lỗi tách dấu phẩy.
- Tên file, helper nội bộ chi tiết và cấu trúc chia nhỏ component miễn giữ đúng ranh giới module (`src/shared/`, `src/main/`, `src/preload/`, `src/renderer/`) và hợp đồng IPC.
- Bố cục hiển thị chi tiết của danh sách 5 cột trong bảng Preview và nhãn phụ trợ trong `QueueItemDrawer` tuân theo phong cách thị giác Ant Design 6 hiện có (`#1f5c52`, `tabular-nums`).
- Cách tổ chức các lát cắt triển khai (implementation slices) sao cho mỗi commit đều pass `typecheck`, `lint` và toàn bộ unit tests.

---

## 6. Lộ trình triển khai đề xuất (4 lát cắt dọc)

| Lát cắt | Phạm vi chính | Kiểm chứng |
|---|---|---|
| **Slice 3.1 — Multi-Provider SQLite & Unified Content Model** | `contentFormat.ts`, migration `platform_connections` + `app_secrets` + `import_queue` (`title`/`description`/`tags`), `readImport` 5 cột & tương thích 3 cột cũ, `importWarnings` mở rộng YouTube | Unit tests migration, `contentFormat`, `readImport`, `importWarnings` + typecheck + lint |
| **Slice 3.2 — Google OAuth Desktop & Multi-Account YouTube** | Nâng cấp `oauthServer` port `0`, `youtubeOAuth.ts` (PKCE + `shell.openExternal`), `connectYoutubeAccount.ts`, `reconnectConnection` phân tuyến theo `provider` | Unit tests OAuth PKCE, loopback port 0, connect/reconnect YouTube, secret redaction |
| **Slice 3.3 — YouTube Resumable Publisher, Scheduler & IPC** | `youtubeClient.ts` (auto-refresh token), `youtubeAdapter.ts` (chunked upload + comment), `youtubePublisher.ts`, `publishDispatcher.ts`, `errorClassifier.ts` YouTube, IPC mới/mở rộng | Unit tests resumable chunk upload, `ambiguousPublish`, `quotaExceeded`, auth isolation, IPC |
| **Slice 3.4 — UI App Shell Đa Nền Tảng & Tài liệu** | `PlatformBadge`, `AccountsSettingsPage`, `QueuePage` (filter `YT`), `QueueItemDrawer` (4 trường), `ChannelScheduleDrawer` (YouTube privacy/kids), `ImportPage` (5 cột), cập nhật `README.md` | Renderer unit tests cho tất cả màn hình mới + `typecheck` + `lint` + `test:run` + `build` + `build:win` |
