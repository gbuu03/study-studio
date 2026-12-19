# Triển khai Study Studio lên Fly.io

Hướng dẫn này đưa Study Studio (phiên bản nhiều người dùng, đăng nhập bằng email + mật khẩu, đăng ký theo mã mời, thư viện riêng tư) lên **Fly.io** với một máy chủ nhỏ + ổ đĩa bền (volume).

## 1. Kiến trúc khi chạy production

- **1 máy ảo Fly** (`shared-cpu-1x`, 1 GB RAM, region `sin` – Singapore, gần Việt Nam).
- **1 volume bền** tên `study_data` gắn vào `/data` (mặc định 3 GB): chứa `study.db` (SQLite), tài liệu đã trích xuất và tệp người dùng tải lên. Ảnh/tệp PMBOK **không** nằm trong Docker image.
- **Docker image** gồm Node 24, Python 3 + PyMuPDF 1.28.7, Tesseract OCR (eng) để xử lý tài liệu mới.
- **HTTPS** do Fly tự cấp (`https://<tên-app>.fly.dev`); có thể gắn tên miền riêng trong Fly Console → Certificates.
- **Đăng ký invite-only**: admin tạo mã mời trong mục **Quản trị**; người dùng đăng ký bằng email + mật khẩu + mã mời.
- **Dữ liệu riêng tư**: mỗi người dùng có thư viện tài liệu và dữ liệu học riêng; không có thư viện PMBOK dùng chung.
- **Giới hạn mặc định**: tối đa 10 tài liệu / tài khoản, 1.024 MB tài liệu / tài khoản (đổi bằng biến môi trường bên dưới).

Chi phí tham khảo (giá Fly.io 12/2026, chưa gồm thuế):

| Khoản | Giá |
|---|---|
| Máy `shared-cpu-1x`, 1 GB RAM chạy liên tục | ~$6.70 / tháng |
| Volume 3 GB | ~$0.45 / tháng |
| Băng thông ra (Singapore) | ~$0.04 / GB (dùng học cá nhân rất ít) |
| **Tổng** | **~$7.2 / tháng** — Free plan tặng $5 usage/tháng sau khi thêm thẻ → còn **~$2.2 / tháng** |

Muốn tiết kiệm hơn: đổi `memory = "512mb"` trong `fly.toml` (máy ~$3.69/tháng + volume ~$0.45 → nằm trong $5 free), nhưng OCR tài liệu scan lớn có thể chậm hoặc hết RAM. Khuyến nghị giữ 1 GB.

## 2. Chuẩn bị (một lần)

1. Tạo tài khoản Fly.io và thêm thẻ thanh toán (Free plan vẫn cần thẻ để nhận $5 usage/tháng).
2. Cài `flyctl` trên Windows (PowerShell):

   ```powershell
   iwr https://fly.io/install.ps1 -useb | iex
   ```

   Mở terminal mới rồi kiểm tra:

   ```powershell
   fly version
   fly auth login
   ```

3. Chọn một tên app **duy nhất toàn cầu** và sửa dòng đầu `fly.toml`:

   ```toml
   app = "study-studio-tenban"
   ```

   (Có thể đổi `primary_region` nếu muốn vùng khác; `sin` là Singapore.)

## 3. Tạo app, volume và tài khoản admin đầu tiên

Chạy trong thư mục `study-studio`:

```powershell
fly apps create study-studio-tenban --org personal
fly volumes create study_data --region sin --size 3 --yes
```

`study_data` phải trùng `source` trong `[mounts]` của `fly.toml`. (Nếu bỏ qua bước tạo volume, `fly deploy` có thể tự tạo nhờ `initial_size = "3gb"`, nhưng tạo trước cho chắc.)

Đặt tài khoản quản trị đầu tiên qua secrets (khuyến nghị — website sẽ sẵn sàng đăng nhập ngay sau khi deploy):

```powershell
fly secrets set STUDIO_ADMIN_EMAIL="ban@example.com" STUDIO_ADMIN_PASSWORD="MatKhauManh123!" STUDIO_ADMIN_NAME="Tên bạn"
```

Nếu **không** đặt secrets này, lần đầu mở web sẽ hiện trang **“Thiết lập không gian học của bạn”** để tự tạo tài khoản quản trị.

## 4. Deploy

```powershell
fly deploy
```

Lần đầu sẽ build Docker image (cài Python, PyMuPDF, Tesseract — mất vài phút). Sau khi xong:

```powershell
fly status
fly logs
fly open
```

Mở `https://<tên-app>.fly.dev`, đăng nhập bằng tài khoản admin. Vào **Quản trị** để tạo mã mời và gửi cho người học.

## 5. Biến môi trường & secrets

Đặt trong `fly.toml` (`[env]`) hoặc `fly secrets set ...`:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `STUDIO_ADMIN_EMAIL`, `STUDIO_ADMIN_PASSWORD`, `STUDIO_ADMIN_NAME` | (trống) | Tự tạo admin đầu tiên khi DB chưa có tài khoản. Nên đặt bằng **secrets**, không để trong fly.toml. |
| `STUDIO_MAX_DOCS` | `10` | Số tài liệu tối đa mỗi tài khoản. |
| `STUDIO_USER_QUOTA_MB` | `1024` | Dung lượng tài liệu tối đa mỗi tài khoản (MB). |
| `STUDIO_INVITE_ONLY` | `1` | `1` = chỉ đăng ký bằng mã mời. |
| `STUDIO_ALLOW_LOCAL_PATHS` | `0` | `1` mới cho phép “Nhập từ đường dẫn máy chủ” (chỉ dùng khi chạy cục bộ — **không bật** trên web công khai). |
| `STUDIO_ALLOW_PRIVATE_AI` | `0` | `1` cho phép Base URL AI trỏ tới localhost/mạng nội bộ (chỉ dùng cục bộ với Ollama). Trên Fly để `0` để chặn SSRF. |
| `COOKIE_SECURE` | `auto` | `auto` tự đặt cờ `Secure` khi request là HTTPS (Fly luôn HTTPS). |
| `PORT`, `HOST`, `STUDIO_DATA_DIR` | `8080`, `0.0.0.0`, `/data` | Đã cấu hình trong Dockerfile/fly.toml. |

## 6. Luồng sử dụng cho người dùng

1. Admin đăng nhập → **Quản trị** → tạo mã mời (có thể gắn với email cụ thể, đặt hạn 1–30 ngày).
2. Người học mở link → **Đăng ký bằng mã mời** → nhập tên, email, mã mời, mật khẩu (≥ 8 ký tự).
3. Người học vào **Thư viện của bạn** → tải tài liệu của riêng họ lên (PDF kể cả bản scan, DOCX, EPUB, TXT, MD).
4. Học bình thường; đổi mật khẩu tại **Cài đặt → Tài khoản**.
5. Admin có thể khoá/mở, đặt lại mật khẩu, xoá người dùng hoặc thu hồi mã mời trong **Quản trị**.

Lưu ý bản quyền: không tải lên/phát hành tài liệu có bản quyền (như PDF PMBOK) cho người khác khi chưa được phép; bản deploy này không kèm sẵn PMBOK.

## 7. Sao lưu & khôi phục

- Fly tự chụp snapshot volume hằng ngày (`snapshot_retention = 7` trong `fly.toml`). Xem trong Fly Console → Volumes → `study_data` → Snapshots.
- Tạo bản sao SQLite nhất quán ngay lúc đang chạy:

  ```powershell
  fly ssh console -C "node /app/scripts/backup.js"
  # → in ra đường dẫn, ví dụ /data/backups/study-2026-12-19T12-30-00.db
  fly ssh sftp get /data/backups/study-2026-12-19T12-30-00.db .\study-backup.db
  ```

- Người dùng cũng có thể tự xuất/nhập dữ liệu học trong **Cài đặt → Sao lưu & khôi phục** (không gồm API key, không gồm file tài liệu).

## 8. Cập nhật phiên bản

```powershell
fly deploy
```

Dữ liệu trong volume `/data` được giữ nguyên. Nếu thay đổi `fly.toml` sang RAM lớn hơn, `fly deploy` sẽ áp dụng cấu hình mới.

## 9. Giới hạn & khi cần nâng cấp

- Một máy + một volume là điểm đơn; phù hợp nhóm học nhỏ (vài chục người dùng, tài liệu vừa phải). SQLite + FTS5 đủ nhanh cho quy mô này.
- Volume của Fly không gắn đồng thời cho nhiều máy → **không tăng `fly scale count`** khi còn dùng SQLite trên volume. Muốn nâng cấp: tăng RAM (`fly scale memory 2048` + sửa `[[vm]] memory = "2gb"`), tăng volume (`fly volumes extend <id> --size 10`).
- Khi số người dùng/tải tăng nhiều: chuyển SQLite sang Postgres (Fly Managed Postgres hoặc Supabase), tệp sang object storage (Tigris/R2/S3) và tách worker OCR; khi đó mới scale ngang được.

## 10. Xử lý sự cố nhanh

| Hiện tượng | Cách xử lý |
|---|---|
| `fly deploy` báo tên app đã tồn tại | Đổi `app` trong `fly.toml` sang tên khác duy nhất. |
| Deploy lỗi thiếu volume / mount | Chạy `fly volumes create study_data --region sin --size 3 --yes` rồi deploy lại. |
| Health check fail | Xem `fly logs`; kiểm tra `PORT=8080`, `HOST=0.0.0.0` còn trong `fly.toml`/Dockerfile. |
| Không đăng nhập được sau deploy | Kiểm tra secrets `STUDIO_ADMIN_EMAIL` / `STUDIO_ADMIN_PASSWORD`; hoặc xoá volume để tạo lại từ đầu (mất dữ liệu). |
| Người dùng quên mật khẩu | Admin vào **Quản trị → Người dùng → Đặt lại mật khẩu** (để trống để sinh mật khẩu tạm) rồi gửi mật khẩu mới. |
| Upload báo vượt dung lượng / giới hạn tài liệu | Tăng `STUDIO_MAX_DOCS`, `STUDIO_USER_QUOTA_MB` hoặc nâng volume. |
| OCR tài liệu scan bị chậm/lỗi | Tăng RAM lên 2 GB hoặc giảm kích thước file trước khi upload. |

## 11. Chạy cục bộ (không qua Fly)

- Windows: nhấp đúp `start.bat` (bật sẵn `STUDIO_ALLOW_LOCAL_PATHS=1` và `STUDIO_ALLOW_PRIVATE_AI=1` cho nhập đường dẫn & Ollama local). Lần đầu chạy sẽ hiện trang **Thiết lập** để tạo admin; nếu `data/study.db` còn dữ liệu kiểu cũ (như PMBOK đã nạp sẵn), dữ liệu đó được gán cho admin đầu tiên.
- Hoặc `node server.js` rồi mở `http://localhost:5180`.
- Docker cục bộ:

  ```powershell
  docker build -t study-studio .
  docker run -p 8080:8080 -v study_data:/data -e STUDIO_ADMIN_EMAIL=admin@example.com -e STUDIO_ADMIN_PASSWORD=adminpass123 study-studio
  ```
