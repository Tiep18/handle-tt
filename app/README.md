# Handle TT — Lịch đăng Reel & Shorts đa tài khoản

Ứng dụng desktop Windows chạy cục bộ (local-only) để quản lý nhiều tài khoản Meta (Facebook / Instagram) và Google / YouTube, nhập danh sách video từ Excel theo từng kênh an toàn, xếp lịch tự động độc lập theo Page / Instagram / YouTube và đăng video ngắn kèm bình luận đầu tiên.

## Yêu cầu hệ thống

- Windows 10/11 (x64).
- **Meta (Facebook & Instagram):** Ít nhất một Meta App (Facebook Login for Business) đã cấu hình `App ID` và `Config ID` cùng các quyền:
  - Facebook: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `pages_manage_engagement` (và `business_management` nếu Page thuộc Meta Business Portfolio).
  - Instagram Professional: `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`.
- **YouTube Shorts (Google Cloud):** Một OAuth 2.0 Client loại **Desktop app** trên Google Cloud Console đã bật **YouTube Data API v3**, cung cấp `Client ID` và `Client Secret` với 3 quyền:
  - `https://www.googleapis.com/auth/youtube.upload` (tải video Shorts lên kênh)
  - `https://www.googleapis.com/auth/youtube.force-ssl` (đăng bình luận đầu tiên qua `commentThreads.insert`)
  - `https://www.googleapis.com/auth/youtube.readonly` (đọc danh sách và tên kênh YouTube của tài khoản)
- (Tùy chọn) `ffprobe` trong `PATH` để kiểm tra tỷ lệ khung hình 9:16 khi nhập Excel.

## Giao diện 5 màn hình (Desktop App Shell)

Thanh điều hướng bên trái và thanh trạng thái trên cùng cho phép chuyển nhanh giữa 5 màn hình:

1. **Tổng quan (`Overview`)**: Theo dõi các chỉ số KPI (tổng bài đang chờ, kênh đang hoạt động, mục cần xử lý, lịch đăng kế tiếp gần nhất theo giờ Việt Nam UTC+07), cảnh báo tài khoản cần kết nối lại và bảng sức khỏe từng kênh (ngày dự kiến cạn hàng đợi, thao tác nhanh **Xem hàng đợi** / **Nhập Excel** / **Kết nối lại**).
2. **Hàng đợi & Lịch (`Queue`)**: Bố cục 2 cột Master-Detail.
   - Cột trái (**Danh sách kênh**): tìm kiếm nhanh, lọc theo `Tất cả`, `FB`, `IG`, `YT`, `Có lỗi`, xem `Tất cả kênh` hoặc chọn từng kênh được gom nhóm theo tài khoản Meta / Google.
   - Cột phải (**Không gian kênh**): lọc trạng thái theo 4 tab (**Chờ đăng**, **Cần xử lý**, **Hoàn tất**, **Đã hủy**), bật/tắt nhanh **Tạm dừng kênh**, mở ngăn kéo **Lịch & Ngày nghỉ** (bao gồm **Cài đặt đăng YouTube** cho kênh YouTube), hoặc bấm vào từng dòng để mở ngăn kéo chi tiết bài đăng (`QueueItemDrawer`) — sửa `title` / `description` / `tag` / `comment` bài chờ, dời giờ thủ công (`Đặt tay`), mở khóa về lịch tự động, hủy bài, thử lại bình luận, kiểm tra phiên Instagram hoặc xếp lại lịch bài cần kiểm tra (sau khi xác nhận chưa trùng video trên nền tảng).
3. **Nhập Excel (`Import Studio`)**: Quy trình nhập an toàn theo kênh cho Facebook, Instagram và YouTube Shorts.
4. **Nhật ký (`Audit Log`)**: Tra cứu lịch sử xác thực, nhập Excel, lịch đăng, tự thử lại, đăng video và bình luận theo tài khoản, kênh, mức độ (`Thông tin`, `Cảnh báo`, `Lỗi`) và danh mục.
5. **Tài khoản & Cài đặt (`Accounts & Settings`)**: Cấu hình Meta App mặc định, Google / YouTube OAuth mặc định, quản lý nhiều tài khoản Meta và YouTube, bật/tắt quản lý từng Page / IG / YouTube và tùy chọn vận hành Windows.

## Cấu hình Meta App, Google / YouTube OAuth & Quản lý tài khoản

### Meta (Facebook & Instagram)

1. Mở **Tài khoản & Cài đặt** → mục **Cấu hình Meta App mặc định**, nhập **App ID mặc định**, **Config ID mặc định** và **Graph Version mặc định** (ví dụ `v26.0`), rồi bấm **Lưu cấu hình**.
   - _(Tùy chọn dự phòng)_ Bạn vẫn có thể đặt file `.env` trong `%APPDATA%\Handle TT` với `META_APP_ID`, `META_CONFIG_ID`, `META_GRAPH_VERSION`; nếu cơ sở dữ liệu chưa có cấu hình, ứng dụng sẽ tự nạp các giá trị này làm mặc định.
2. Bấm **Thêm tài khoản Meta** để đăng nhập qua trình duyệt hệ thống (callback `https://localhost:42813/oauth/callback`):
   - Chọn **Dùng cấu hình mặc định**, hoặc chọn **Nhập App ID / Config ID riêng cho tài khoản này** nếu mỗi tài khoản Meta dùng một Meta App khác nhau.

### Google / YouTube Shorts (Desktop OAuth PKCE)

1. Trên **Google Cloud Console**:
   - Tạo OAuth 2.0 Client ID với **Application type = Desktop app** (ứng dụng dùng PKCE + loopback `http://127.0.0.1:<port>/oauth/callback` nên không cần cấu hình redirect URI cố định).
   - Bật **YouTube Data API v3** và thêm 3 scope (`youtube.upload`, `youtube.force-ssl`, `youtube.readonly`).
   - **Lưu ý trạng thái Publishing status (_Testing_ vs _In Production_):** Nếu OAuth consent screen đang ở chế độ **Testing**, Google tự thu hồi `refresh_token` sau **7 ngày** (khi hết hạn, tài khoản chuyển sang **Cần kết nối lại** để đăng nhập lại không mất hàng đợi). Chuyển sang **In Production** (và hoàn tất xác minh Google nếu dùng cho nhiều người ngoài danh sách Test users) để giữ refresh token dài hạn.
2. Mở **Tài khoản & Cài đặt** → mục **Google / YouTube OAuth mặc định**, nhập **Client ID mặc định** và **Client Secret mặc định**, rồi bấm **Lưu cấu hình Google** (`Client Secret` được mã hóa bằng Windows `safeStorage`, không hiển thị lại dạng văn bản thường; có thể bấm **Xóa Client Secret** khi cần).
3. Bấm **Thêm tài khoản YouTube** để đăng nhập Google qua trình duyệt hệ thống (có thể chọn **Dùng cấu hình mặc định** hoặc nhập **Client ID / Client Secret** riêng cho từng tài khoản Google).

### Quản lý kết nối & cài đặt kênh YouTube

- **Kết nối lại**: Làm mới token OAuth khi phiên hết hạn hoặc cần cấp lại quyền mà không làm mất hàng đợi hay lịch của kênh.
- **Ngắt kết nối**: Xóa token đăng bài của các kênh đang thuộc tài khoản đó khỏi máy (hàng đợi và nhật ký vẫn được giữ lại).
- **Công tắc quản lý từng Page / IG / YouTube**: Bật hoặc tắt việc quản lý và lên lịch cho từng kênh riêng lẻ. Kênh đang tắt sẽ không hiển thị trong **Tổng quan**, **Hàng đợi** hoặc bộ chọn nhập Excel.
- **Cài đặt đăng YouTube (`Quyền riêng tư` & `Trẻ em`)**: Trong **Hàng đợi & Lịch** → **Lịch & Ngày nghỉ** của từng kênh YouTube, chọn **Quyền riêng tư mặc định** (`Công khai` / `Không công khai` / `Riêng tư`) và bật/tắt **Nội dung dành cho trẻ em** (`madeForKids`, mặc định tắt).

> Bộ cài không chứa `.env`, khóa bí mật hoặc token. Token và `Client Secret` được mã hóa cục bộ bằng Windows `safeStorage` trong `%APPDATA%\Handle TT\import-queue.sqlite`.
>
> **Nâng cấp từ bản thử nghiệm cũ (`%APPDATA%\app`):** Khi khởi động lần đầu, Handle TT tự động sao chép một lần `.env` và `import-queue.sqlite` từ `%APPDATA%\app` sang `%APPDATA%\Handle TT` nếu đích chưa có file.

## Nhập Excel an toàn theo từng kênh

Đặt file video `.mp4` (khuyến nghị tỷ lệ 9:16; YouTube Shorts tối đa 180 giây ở khung dọc/vuông) trong một thư mục gốc và chọn file `.xlsx`.

### Chuẩn 5 cột mới (khuyến nghị cho cả Meta và YouTube Shorts)

| Cột              | Bắt buộc             | Mô tả                                                                                                                                 |
| ---------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `video_filename` | Có                   | Tên file `.mp4` nằm trực tiếp trong thư mục video đã chọn (ví dụ `clip-01.mp4`)                                                       |
| `title`          | Có với YouTube       | Tiêu đề video (1–100 ký tự đối với YouTube Shorts; có thể để trống nếu chỉ đăng Facebook/Instagram và đã có `description` hoặc `tag`) |
| `description`    | Tùy chọn             | Mô tả chi tiết (tối đa 5.000 ký tự trên YouTube)                                                                                      |
| `tag`            | Tùy chọn             | Danh sách tag ngăn cách bằng dấu phẩy, xuống dòng hoặc `#tag` (YouTube: không chứa `<` hoặc `>`, tổng chuỗi chuẩn hóa ≤ 500 ký tự)    |
| `comment`        | Có (có thể để trống) | Bình luận đầu tiên (ví dụ link affiliate), dùng chung cho Facebook, Instagram và YouTube                                              |

- **Ghép caption tự động cho Facebook & Instagram:** Khi đăng lên Meta, ứng dụng tự ghép `title`, `description` và các tag đã chuẩn hóa thành `#hashtag` (ngăn cách bằng dòng trống) và kiểm tra tổng độ dài hợp lệ từ 1 đến **2.200 ký tự**.
- **Tương thích ngược file Excel 3 cột cũ (`video_filename`, `caption`, `comment`):** Các file 3 cột cũ vẫn đọc bình thường cho Facebook/Instagram; nếu chọn kênh YouTube cho dòng 3 cột cũ, ứng dụng tự lấy dòng không rỗng đầu tiên của `caption` (tối đa 100 ký tự) làm tiêu đề YouTube Shorts và hiển thị cảnh báo yêu cầu xác nhận trước khi xếp lịch. Không được trộn cột `caption` với `title`/`description`/`tag` trong cùng một sheet.

Các cơ chế bảo vệ khi nhập:

- **Kiểm tra động theo kênh đã chọn:** Khi chọn kênh YouTube cho dòng 5 cột bị thiếu `title` hoặc chứa tag không hợp lệ (`<`, `>`), hoặc chọn Facebook/Instagram cho dòng có caption ghép vượt 2.200 ký tự, bảng xem trước báo lỗi ngay tại cột **Kiểm tra** và khóa nút **Xác nhận xếp lịch** cho tới khi bạn đổi kênh hoặc sửa dữ liệu.
- **Không tự chọn tất cả kênh:** Khi có từ 2 kênh đang bật trở lên, danh sách kênh mặc định luôn bắt đầu ở trạng thái trống (trừ khi bạn đi từ nút **+ Nhập Excel cho kênh này** hoặc chỉ có đúng 1 kênh đang bật). Nếu mở từ một Facebook Page có Instagram liên kết (hoặc ngược lại), nút **Thêm kênh liên kết** cho phép thêm nhanh kênh cặp đôi chỉ với 1 lần bấm.
- **Nhớ thư mục theo kênh (`lastImportDir`):** Mỗi kênh lưu lại thư mục lần nhập gần nhất để mở sẵn hộp thoại chọn file/thư mục cho lần nhập kế tiếp của kênh đó.
- **Cảnh báo link trên Instagram & YouTube:** Nếu có dòng chọn Instagram với bình luận chứa URL, hoặc chọn YouTube với URL trong mô tả/bình luận, ứng dụng hiển thị banner lưu ý liên kết ngoài có thể không bấm trực tiếp được (nội dung vẫn giữ nguyên khi đăng).
- **Xác nhận đăng trùng nền tảng:** Nếu bất kỳ dòng hợp lệ nào chọn từ 2 kênh trở lên trên cùng một nền tảng (`Facebook`, `Instagram` hoặc `YouTube`), ứng dụng hiển thị cảnh báo danh sách dòng bị ảnh hưởng và khóa nút **Xác nhận xếp lịch** cho đến khi bạn tick ô **Tôi xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng**.

## Lịch kênh, ngày nghỉ, tự thử lại, hạn mức YouTube & cô lập lỗi xác thực

- **Lịch độc lập, ngày nghỉ & khoảng tạm dừng:** Trong **Hàng đợi & Lịch** → **Lịch & Ngày nghỉ**, mỗi kênh có thể cấu hình thứ chạy trong tuần, 1–24 khung giờ (giờ Việt Nam UTC+07, mặc định `09:00`, `12:00`, `19:00`), danh sách **Ngày nghỉ (`YYYY-MM-DD`)**, các **Khoảng ngày tạm dừng**, và công tắc **Tạm dừng kênh**. Có thể dùng **Áp dụng lịch này cho nhiều kênh khác...** để cập nhật hàng loạt và tự sắp xếp lại các bài chưa khóa giờ.
- **Giữ nguyên bài đặt tay:** Các bài được dời giờ thủ công (`Đặt tay`) vẫn giữ đúng giờ khi lịch kênh thay đổi cho tới khi bạn bấm **Mở khóa về lịch tự động**.
- **Tự thử lại thông minh (1 / 5 / 15 phút) & bảo vệ chống đăng trùng (`ambiguous_publish`):** Lỗi mạng tạm thời, HTTP 429 hoặc 5xx được tự động chuyển sang trạng thái `Chờ thử lại` với thời gian chờ tăng dần **1 phút → 5 phút → 15 phút** (tối đa 3 lần, tôn trọng `Retry-After` nếu nền tảng trả về) trước khi chuyển sang **Cần xử lý**. Các lỗi mơ hồ sau bước hoàn tất đăng video (ví dụ rớt mạng ngay lúc `finish` / `media_publish` trên Meta hoặc ngay sau khi gửi chunk cuối của phiên resumable upload lên YouTube) được phân loại `ambiguous_publish` và chuyển sang **Cần kiểm tra** (`review`) — không bao giờ tự đăng lại để tránh trùng video.
- **Hạn mức YouTube API hàng ngày (`quotaExceeded` / `dailyLimitExceeded` / `uploadLimitExceeded`):** YouTube Data API v3 có quota mặc định 10.000 units/ngày (~1.600 units cho mỗi lượt `videos.insert`, tương đương khoảng 6 video/ngày nếu chưa xin tăng quota). Khi chạm giới hạn ngày, mục đăng chuyển sang **Cần xử lý** ngay lập tức (không đốt retry vô ích) với thông báo chờ reset quota.
- **Cô lập lỗi xác thực (`#190` / Google `invalid_grant` / HTTP 401):** Khi một tài khoản Meta hoặc YouTube hết hạn hoặc bị thu hồi token, chỉ tài khoản đó chuyển sang **Cần kết nối lại** và các bài liên quan được giữ ở trạng thái chờ mà không làm gián đoạn hoặc tắt lịch tự động của các tài khoản khác.
- **Upload đồng thời & khay hệ thống:** Trong **Tài khoản & Cài đặt**, có thể chỉnh giới hạn upload đồng thời (1–5 lượt, mặc định 2 lượt theo vòng tròn giữa các tài khoản), bật **Giữ ứng dụng trong khay hệ thống khi đóng cửa sổ**, **Khởi động cùng Windows** (bản cài đặt Windows) và **Thông báo trên máy**.

## Phát triển, kiểm thử & đóng gói

Chạy trong thư mục `app`:

```bash
# Cài dependencies
npm install

# Chạy chế độ phát triển
npm run dev

# Kiểm tra kiểu, lint và toàn bộ unit test (chạy trên runtime Node 22 của Electron)
npm run typecheck
npm run lint
npm run test:run

# Build và tạo bộ cài Windows NSIS (app/dist/handle-tt-1.0.0-setup.exe)
npm run build
npm run build:win
```
