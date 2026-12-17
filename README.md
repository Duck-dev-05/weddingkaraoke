# ViKara Wedding

Ứng dụng Windows vận hành karaoke và trình chiếu tiệc cưới. Phạm vi hiện tại tập trung vào thư viện nhạc Karaoke YouTube, điều khiển hàng chờ, màn hình TV ngoài, video chào mừng cục bộ, quản lý âm thanh, cài đặt sự kiện và sao lưu/khôi phục dữ liệu.

Xây dựng bằng **Tauri 2 + React 19 + TypeScript + Vite + SQLite**.

## Các tính năng chính

- **Thư viện nhạc & hàng chờ**:
  - Tìm kiếm Karaoke YouTube và xác minh khả năng phát nhúng bằng YouTube IFrame Player API.
  - Chọn người hát/số bàn, lọc theo thể loại và tông giọng, sắp xếp hàng chờ; hỗ trợ phát trực tiếp bài từ thư viện vào hàng chờ.
- **Màn hình TV ngoài**:
  - Phát Karaoke YouTube và hiển thị lời chào sự kiện.
  - Phát video chào mừng cục bộ (`MP4`, `WebM`, `MOV`) khi không có bài Karaoke đang phát.
  - Hỗ trợ màn hình TV ngoài và đồng bộ điều khiển phát.
- **Cài đặt & dữ liệu sự kiện**:
  - Quản lý thông tin sự kiện, màn hình/TV, video chào mừng, thiết bị âm thanh và tùy chọn phát nhạc.
  - Xem lịch sử, sao lưu và khôi phục dữ liệu bằng tệp JSON; hỗ trợ các bản sao lưu cũ mà không nhập lại những trường Wishes đã ngừng sử dụng.

Wishes, Đăng ký Karaoke và Cổng khách/QR đã được gỡ khỏi giao diện và luồng vận hành. Dữ liệu sự kiện SQLite hiện có, schema và lịch sử migration được giữ nguyên; các trường Wishes cũ trong bản sao lưu được bỏ qua khi khôi phục.

## Chạy và kiểm thử dự án

```bash
npm install
npm run dev        # chạy giao diện web tại http://127.0.0.1:14200
npm run typecheck  # kiểm tra TypeScript (tsc --noEmit)
npm test           # chạy bộ kiểm thử Vitest
npm run build      # đóng gói frontend production
npm run test:rust  # chạy kiểm thử Rust
npm run tauri dev  # chạy ứng dụng desktop Windows (yêu cầu Rust + Tauri CLI)
```
