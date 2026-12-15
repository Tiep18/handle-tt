# app

An Electron application with React and TypeScript

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Project Setup

### Cấu hình bản cài Windows

Tạo file `.env` trong `%APPDATA%\app` (thư mục dữ liệu mặc định của ứng dụng) với `META_APP_ID`, `META_CONFIG_ID` và `META_GRAPH_VERSION`, rồi mở lại ứng dụng và kết nối Meta. Bộ cài không chứa file cấu hình hoặc token. Dùng `npm run build:win` trong thư mục `app` để tạo bộ cài.

### Chạy dưới khay hệ thống trên Windows

Trong **Hàng đợi đã lưu**, bật **Giữ ứng dụng trong khay hệ thống khi đóng cửa sổ** nếu muốn lịch tiếp tục chạy sau khi bấm nút X. Tùy chọn này mặc định tắt. Chế độ tự động đăng vẫn có công tắc riêng.

Bấm biểu tượng **Lịch đăng Reel** ở khay Windows để mở lại cửa sổ. Nếu biểu tượng bị ẩn, mở nhóm biểu tượng cạnh đồng hồ. Menu chuột phải có **Tạm dừng tự động đăng** và **Thoát ứng dụng**. Tạm dừng ngăn app bắt đầu lượt gửi mới. Một yêu cầu đã gửi có thể hoàn tất. Thoát ứng dụng dừng bộ chạy lịch.

**Khởi động cùng Windows** khả dụng trong bản đóng gói. Nếu chế độ khay hệ thống được bật, app khởi động dưới khay khi bạn đăng nhập Windows. Việc khởi động app giữ nguyên trạng thái tự động đăng đã lưu.

**Thông báo trên máy** báo khi Reel hoặc bình luận cần xử lý, kết nối Meta cần cập nhật, file video bị thiếu, lịch được tạm dừng hoặc bài lỡ giờ được dời. Bấm thông báo để mở hàng đợi. Windows có thể ẩn thông báo tùy theo cài đặt hệ thống.

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```
