# Handle TT — Lịch đăng Reel

Ứng dụng desktop Windows chạy cục bộ (local-only) để nhập danh sách video từ Excel, xếp lịch đăng tự động theo từng kênh độc lập và đăng Reel kèm bình luận affiliate lên Facebook Pages và Instagram Professional.

## Yêu cầu hệ thống

- Windows 10/11 (x64).
- Một Meta App cá nhân có Facebook Page và tài khoản Instagram Professional đã liên kết, cùng quyền:
  - Facebook: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `pages_manage_engagement` (và `business_management` nếu Page thuộc Meta Business Portfolio).
  - Instagram: `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`.
- (Tùy chọn) `ffprobe` trong `PATH` nếu muốn tự động kiểm tra tỷ lệ khung hình 9:16 khi nhập Excel.

## Cấu hình bản cài Windows

1. Tạo file `.env` trong thư mục dữ liệu người dùng `%APPDATA%\Handle TT` với các biến:

   ```dotenv
   META_APP_ID=...
   META_CONFIG_ID=...
   META_GRAPH_VERSION=v26.0
   ```

2. Mở lại **Handle TT** và bấm **Kết nối Meta** để đăng nhập qua trình duyệt hệ thống (callback `https://localhost:42813/oauth/callback`).

> Bộ cài không chứa `.env`, khóa bí mật hoặc token. Token được mã hóa cục bộ bằng Windows `safeStorage` trong SQLite.
>
> **Nâng cấp từ bản thử nghiệm cũ (`%APPDATA%\app`):** Khi khởi động lần đầu, Handle TT tự động sao chép một lần `.env` và `import-queue.sqlite` từ `%APPDATA%\app` sang `%APPDATA%\Handle TT` nếu đích chưa có file. Nếu bản cũ từng bật **Khởi động cùng Windows**, hãy gỡ bản cũ rồi bật lại tùy chọn này trong Handle TT.

## Định dạng file Excel & thư mục video

Đặt file video `.mp4` (nên theo tỷ lệ 9:16) trong một thư mục gốc và chọn thư mục đó khi nhập. Trang tính đầu tiên của file `.xlsx` sử dụng 3 cột:

| Cột              | Bắt buộc             | Mô tả                                                                                 |
| ---------------- | -------------------- | ------------------------------------------------------------------------------------- |
| `video_filename` | Có                   | Tên file `.mp4` nằm trực tiếp trong thư mục video đã chọn (ví dụ `clip-01.mp4`)       |
| `caption`        | Có                   | Nội dung mô tả bài đăng (tối đa 2.200 ký tự)                                          |
| `comment`        | Có (có thể để trống) | Bình luận đầu tiên (thường chứa link affiliate), dùng chung cho Facebook và Instagram |

- **Lưu ý trên Instagram:** Link trong bình luận Instagram không hiển thị dạng bấm trực tiếp như trên Facebook, nhưng ứng dụng vẫn giữ nguyên nội dung bình luận đã chuẩn bị.

## Vận hành, khay hệ thống & khôi phục

- **Lịch độc lập theo kênh:** Mặc định chạy mỗi ngày lúc `09:00`, `12:00`, `19:00` (giờ Việt Nam, UTC+07). Có thể chỉnh ngày chạy, khung giờ, tạm dừng từng kênh, dời giờ thủ công hoặc hủy bài đang chờ.
- **Bài lỡ giờ:** Khi mở lại máy hoặc mở lại ứng dụng, các bài đã quá giờ sẽ được dời sang khung giờ trống tiếp theo của kênh thay vì đăng dồn hàng loạt.
- **Chạy dưới khay hệ thống:** Trong **Hàng đợi đã lưu**, bật **Giữ ứng dụng trong khay hệ thống khi đóng cửa sổ** nếu muốn lịch tiếp tục chạy sau khi bấm nút X.
  - Bấm biểu tượng **Lịch đăng Reel** ở khay Windows để mở lại cửa sổ.
  - Chuột phải biểu tượng khay có **Mở lịch đăng Reel**, **Tạm dừng tự động đăng** (ngăn lượt gửi mới, lượt đang gửi có thể hoàn tất) và **Thoát ứng dụng**.
- **Khởi động cùng Windows:** Khả dụng trong bản đã đóng gói. Nếu bật cả chế độ khay hệ thống, ứng dụng sẽ khởi động thu gọn dưới khay khi đăng nhập Windows và giữ nguyên trạng thái tự động đăng đã lưu.
- **Thông báo trên máy:** Báo khi Reel hoặc bình luận cần kiểm tra, kết nối Meta cần cập nhật, file video bị thiếu, tự động đăng tạm dừng hoặc bài lỡ giờ được dời.
- **Kết nối lại & sao lưu dữ liệu:** Khi token hết hạn hoặc bị thu hồi, bấm **Cập nhật kênh Meta** để đăng nhập lại mà không mất hàng đợi. Toàn bộ hàng đợi và cài đặt nằm tại `%APPDATA%\Handle TT\import-queue.sqlite`; có thể sao lưu file này khi ứng dụng đã thoát.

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
