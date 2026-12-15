# Handle TT — Lịch đăng Reel đa tài khoản

Ứng dụng desktop Windows chạy cục bộ (local-only) để quản lý nhiều tài khoản Meta, nhập danh sách video từ Excel theo từng kênh an toàn, xếp lịch tự động độc lập theo Page/Instagram và đăng Reel kèm bình luận affiliate.

## Yêu cầu hệ thống

- Windows 10/11 (x64).
- Ít nhất một Meta App (Facebook Login for Business) đã cấu hình `App ID` và `Config ID` cùng các quyền:
  - Facebook: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `pages_manage_engagement` (và `business_management` nếu Page thuộc Meta Business Portfolio).
  - Instagram Professional: `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`.
- (Tùy chọn) `ffprobe` trong `PATH` để kiểm tra tỷ lệ khung hình 9:16 khi nhập Excel.

## Giao diện 5 màn hình (Desktop App Shell)

Thanh điều hướng bên trái và thanh trạng thái trên cùng cho phép chuyển nhanh giữa 5 màn hình:

1. **Tổng quan (`Overview`)**: Theo dõi các chỉ số KPI (tổng bài đang chờ, kênh đang hoạt động, mục cần xử lý, lịch đăng kế tiếp gần nhất theo giờ Việt Nam UTC+07), cảnh báo tài khoản cần kết nối lại và bảng sức khỏe từng kênh (ngày dự kiến cạn hàng đợi, thao tác nhanh **Xem hàng đợi** / **Nhập Excel** / **Kết nối lại**).
2. **Hàng đợi & Lịch (`Queue`)**: Bố cục 2 cột Master-Detail.
   - Cột trái (**Danh sách kênh**): tìm kiếm nhanh, lọc theo `Tất cả`, `FB`, `IG`, `Có lỗi`, xem `Tất cả kênh` hoặc chọn từng kênh được gom nhóm theo tài khoản Meta.
   - Cột phải (**Không gian kênh**): lọc trạng thái theo 4 tab (**Chờ đăng**, **Cần xử lý**, **Hoàn tất**, **Đã hủy**), bật/tắt nhanh **Tạm dừng kênh**, mở ngăn kéo **Lịch & Ngày nghỉ**, hoặc bấm vào từng dòng để mở ngăn kéo chi tiết bài đăng (`QueueItemDrawer`) — sửa `caption`/`comment` bài chờ, dời giờ thủ công (`Đặt tay`), mở khóa về lịch tự động, hủy bài, thử lại bình luận, kiểm tra phiên Instagram hoặc xếp lại lịch bài cần kiểm tra (sau khi xác nhận chưa trùng Reel trên Meta).
3. **Nhập Excel (`Import Studio`)**: Quy trình nhập an toàn theo kênh.
4. **Nhật ký (`Audit Log`)**: Tra cứu lịch sử xác thực, nhập Excel, lịch đăng, tự thử lại, đăng Reel và bình luận theo tài khoản, kênh, mức độ (`Thông tin`, `Cảnh báo`, `Lỗi`) và danh mục.
5. **Tài khoản & Cài đặt (`Accounts & Settings`)**: Cấu hình Meta App mặc định, quản lý nhiều tài khoản Meta, bật/tắt quản lý từng Page/IG và tùy chọn vận hành Windows.

## Cấu hình Meta App & Quản lý nhiều tài khoản Meta

1. Mở **Tài khoản & Cài đặt** → mục **Cấu hình Meta App mặc định**, nhập **App ID mặc định**, **Config ID mặc định** và **Graph Version mặc định** (ví dụ `v26.0`), rồi bấm **Lưu cấu hình**.
   - _(Tùy chọn dự phòng)_ Bạn vẫn có thể đặt file `.env` trong `%APPDATA%\Handle TT` với `META_APP_ID`, `META_CONFIG_ID`, `META_GRAPH_VERSION`; nếu cơ sở dữ liệu chưa có cấu hình, ứng dụng sẽ tự nạp các giá trị này làm mặc định.
2. Bấm **Thêm tài khoản Meta** để đăng nhập qua trình duyệt hệ thống (callback `https://localhost:42813/oauth/callback`):
   - Chọn **Dùng cấu hình mặc định**, hoặc chọn **Nhập App ID / Config ID riêng cho tài khoản này** nếu mỗi tài khoản Meta dùng một Meta App khác nhau.
3. Trên mỗi thẻ tài khoản Meta đã kết nối:
   - **Kết nối lại**: Làm mới token OAuth khi phiên hết hạn hoặc cần cấp lại quyền mà không làm mất hàng đợi hay lịch của kênh.
   - **Ngắt kết nối**: Xóa token đăng bài của các kênh đang thuộc tài khoản đó khỏi máy (hàng đợi và nhật ký vẫn được giữ lại).
   - **Công tắc quản lý từng Page / IG**: Bật hoặc tắt việc quản lý và lên lịch cho từng kênh riêng lẻ. Kênh đang tắt sẽ không hiển thị trong **Tổng quan**, **Hàng đợi** hoặc bộ chọn nhập Excel.

> Bộ cài không chứa `.env`, khóa bí mật hoặc token. Token được mã hóa cục bộ bằng Windows `safeStorage` trong `%APPDATA%\Handle TT\import-queue.sqlite`.
>
> **Nâng cấp từ bản thử nghiệm cũ (`%APPDATA%\app`):** Khi khởi động lần đầu, Handle TT tự động sao chép một lần `.env` và `import-queue.sqlite` từ `%APPDATA%\app` sang `%APPDATA%\Handle TT` nếu đích chưa có file.

## Nhập Excel an toàn theo từng kênh

Đặt file video `.mp4` (khuyến nghị tỷ lệ 9:16) trong một thư mục gốc và chọn file `.xlsx` (trang tính đầu tiên gồm 3 cột):

| Cột              | Bắt buộc             | Mô tả                                                                           |
| ---------------- | -------------------- | ------------------------------------------------------------------------------- |
| `video_filename` | Có                   | Tên file `.mp4` nằm trực tiếp trong thư mục video đã chọn (ví dụ `clip-01.mp4`) |
| `caption`        | Có                   | Nội dung mô tả bài đăng (tối đa 2.200 ký tự)                                    |
| `comment`        | Có (có thể để trống) | Bình luận đầu tiên (ví dụ link affiliate), dùng chung cho Facebook và Instagram |

Các cơ chế bảo vệ khi nhập:

- **Không tự chọn tất cả kênh:** Khi có từ 2 kênh đang bật trở lên, danh sách kênh mặc định luôn bắt đầu ở trạng thái trống (trừ khi bạn đi từ nút **+ Nhập Excel cho kênh này** hoặc chỉ có đúng 1 kênh đang bật). Nếu mở từ một Facebook Page có Instagram liên kết (hoặc ngược lại), nút **Thêm kênh liên kết** cho phép thêm nhanh kênh cặp đôi chỉ với 1 lần bấm.
- **Nhớ thư mục theo kênh (`lastImportDir`):** Mỗi kênh lưu lại thư mục lần nhập gần nhất để mở sẵn hộp thoại chọn file/thư mục cho lần nhập kế tiếp của kênh đó.
- **Cảnh báo link trên Instagram:** Nếu có dòng chọn kênh Instagram và bình luận chứa URL, ứng dụng hiển thị cảnh báo rằng link trong bình luận Instagram không bấm trực tiếp được như trên Facebook (nội dung vẫn giữ nguyên khi đăng).
- **Xác nhận đăng trùng nền tảng:** Nếu bất kỳ dòng hợp lệ nào chọn từ 2 kênh trở lên trên cùng một nền tảng (ví dụ 2 Facebook Page), ứng dụng hiển thị cảnh báo danh sách dòng bị ảnh hưởng và khóa nút **Xác nhận xếp lịch** cho đến khi bạn tick ô **Tôi xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng**.

## Lịch kênh, ngày nghỉ, tự thử lại & cô lập lỗi `#190`

- **Lịch độc lập, ngày nghỉ & khoảng tạm dừng:** Trong **Hàng đợi & Lịch** → **Lịch & Ngày nghỉ**, mỗi kênh có thể cấu hình thứ chạy trong tuần, 1–24 khung giờ (giờ Việt Nam UTC+07, mặc định `09:00`, `12:00`, `19:00`), danh sách **Ngày nghỉ (`YYYY-MM-DD`)**, các **Khoảng ngày tạm dừng**, và công tắc **Tạm dừng kênh**. Có thể dùng **Áp dụng lịch này cho nhiều kênh khác...** để cập nhật hàng loạt và tự sắp xếp lại các bài chưa khóa giờ.
- **Giữ nguyên bài đặt tay:** Các bài được dời giờ thủ công (`Đặt tay`) vẫn giữ đúng giờ khi lịch kênh thay đổi cho tới khi bạn bấm **Mở khóa về lịch tự động**.
- **Tự thử lại thông minh (1 / 5 / 15 phút):** Lỗi mạng tạm thời, HTTP 429 hoặc 5xx được tự động chuyển sang trạng thái `Chờ thử lại` với thời gian chờ tăng dần **1 phút → 5 phút → 15 phút** (tối đa 3 lần, tôn trọng `Retry-After` nếu Meta trả về) trước khi chuyển sang **Cần xử lý**. Các lỗi mơ hồ sau bước hoàn tất đăng Reel (ví dụ rớt mạng ngay lúc `finish` hoặc `media_publish`) không bao giờ tự đăng lại để tránh trùng bài.
- **Cô lập lỗi xác thực `#190`:** Khi một tài khoản Meta hết hạn token (`#190` / HTTP 401), chỉ tài khoản đó chuyển sang **Cần kết nối lại** và các bài liên quan được giữ ở trạng thái chờ mà không làm gián đoạn hoặc tắt lịch tự động của các tài khoản Meta khác.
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
