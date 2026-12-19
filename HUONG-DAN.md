# Hướng dẫn đầy đủ — Study Studio

> Phiên bản 1.0.0 · Node.js + SQLite (FTS5) + giao diện web thuần ES modules · **không có dependency npm**, không CDN, không font ngoài.
>
> Tài liệu liên quan: [`README.md`](README.md) (tóm tắt kỹ thuật) · [`DEPLOY.md`](DEPLOY.md) (chi tiết triển khai Fly.io) · [`DESIGN.md`](DESIGN.md) (hệ thống thiết kế “Drafting Desk”).

---

## Mục lục

1. [Giới thiệu](#1-giới-thiệu)
2. [Bắt đầu nhanh (5 phút)](#2-bắt-đầu-nhanh-5-phút)
3. [Cài đặt chi tiết](#3-cài-đặt-chi-tiết)
4. [Lần đầu sử dụng: tạo quản trị & đăng nhập](#4-lần-đầu-sử-dụng-tạo-quản-trị--đăng-nhập)
5. [Hướng dẫn người học (từng màn hình)](#5-hướng-dẫn-người-học-từng-màn-hình)
6. [Hướng dẫn quản trị viên](#6-hướng-dẫn-quản-trị-viên)
7. [Đưa lên Internet (Fly.io)](#7-đưa-lên-internet-flyio)
8. [Cập nhật mã nguồn từ GitHub](#8-cập-nhật-mã-nguồn-từ-github)
9. [Bảo mật, quyền riêng tư & bản quyền](#9-bảo-mật-quyền-riêng-tư--bản-quyền)
10. [Kiến trúc & API](#10-kiến-trúc--api)
11. [Xử lý sự cố (FAQ)](#11-xử-lý-sự-cố-faq)
12. [Mở rộng](#12-mở-rộng)

---

## 1. Giới thiệu

**Study Studio** là không gian học tập cá nhân cho tài liệu chuyên môn dài (PDF kể cả bản scan, DOCX, EPUB, TXT, Markdown):

- **Thư viện riêng tư**: mỗi tài khoản tự tải tài liệu của mình lên; không có thư viện dùng chung, quản trị viên **không** đọc được tài liệu của người khác.
- **Đọc sâu**: 3 chế độ đọc (chia đôi / văn bản / ảnh trang), đánh dấu 6 màu, ghi chú, bookmark, mục lục, tìm kiếm toàn văn FTS5.
- **Ghi nhớ chủ động**: thẻ ghi nhớ (tạo tay hoặc gợi ý tự động từ tài liệu), ôn tập theo thuật toán **SM-2**, quiz trắc nghiệm sinh tự động.
- **Kế hoạch & thống kê**: lộ trình đọc theo ngày, biểu đồ hoạt động, thống kê theo tài liệu.
- **Gia sư AI (tuỳ chọn)**: trò chuyện với API tương thích OpenAI, có RAG trích dẫn số trang; mỗi người dùng tự cấu hình key riêng.
- **Sẵn sàng làm web app thật**: đăng ký **chỉ bằng mã mời** do quản trị tạo, đăng nhập email + mật khẩu, phân tách dữ liệu theo người dùng, hạn mức tài liệu, sao lưu/khôi phục, sẵn sàng Docker & Fly.io.

Có 2 cách dùng:

| Cách | Phù hợp | Dữ liệu |
|---|---|---|
| **Cục bộ** (Windows `start.bat` hoặc `./start.sh`) | Học một mình trên máy | `data/` trong thư mục dự án |
| **Trên Internet** (Docker / Fly.io) | Chia sẻ cho nhóm học, bạn bè | Volume `/data` trên máy chủ (Fly volume) |

---

## 2. Bắt đầu nhanh (5 phút)

### Cục bộ trên Windows

```bat
git clone <URL-repo-cua-ban> study-studio
cd study-studio
setup.bat      :: lần đầu: tạo .venv + cài PyMuPDF (bỏ qua nếu chỉ đọc tài liệu đã xử lý)
start.bat      :: mở http://localhost:5180
```

Lần đầu mở web → tạo **tài khoản quản trị** → vào **Quản trị** tạo mã mời → gửi người học → họ bấm **Đăng ký bằng mã mời**.

### Trên Internet (Fly.io)

```powershell
fly auth login
fly apps create <ten-app-duy-nhat>
fly volumes create study_data --region sin --size 3 --yes
fly deploy --ha=false --yes
```

Mở `https://<ten-app>.fly.dev` → tạo tài khoản quản trị → tạo mã mời. Chi tiết đầy đủ ở [mục 7](#7-đưa-lên-internet-flyio).

---

## 3. Cài đặt chi tiết

### 3.1. Yêu cầu

| Thành phần | Khi nào cần | Ghi chú |
|---|---|---|
| **Node.js ≥ 22** (khuyến nghị 24/26) | Luôn cần | Dùng `node:sqlite`, `fetch`, `WebSocket` có sẵn — **không cần `npm install`** |
| **Python 3.11+** + gói `pymupdf==2.3` | Khi thêm tài liệu mới | `setup.bat` / `setup.sh` tự tạo `.venv` và cài giúp |
| **Tesseract OCR 5** + `eng.traineddata` | Khi PDF là bản scan (ảnh) | Windows: [UB-Mannheim build](https://github.com/UB-Mannheim/tesseract/wiki) (chọn gói English); Ubuntu/Debian: `sudo apt install tesseract-ocr tesseract-ocr-eng`; macOS: `brew install tesseract` |
| **Docker** (tuỳ chọn) | Chạy bằng container | Ảnh `Dockerfile` đã gói sẵn Node 24 + Python + PyMuPDF + Tesseract |

> Chỉ cần **Node.js** là đủ để chạy máy chủ và đọc tài liệu đã xử lý. Python/PyMuPDF/Tesseract chỉ dùng khi trích xuất tài liệu mới tải lên.

### 3.2. Windows

1. Cài Node.js ≥ 22 từ <https://nodejs.org/>.
2. (Khuyến nghị) Cài Python 3.11+ từ <https://www.python.org/downloads/> — nhớ tick **“Add python.exe to PATH”**.
3. (Khuyến nghị nếu có PDF scan) Cài Tesseract OCR 5 kèm gói **English**.
4. Trong thư mục dự án, nhấp đúp **`setup.bat`** — tạo `.venv`, cài `pymupdf==2.3`, kiểm tra Tesseract.
5. Nhấp đúp **`start.bat`** — máy chủ chạy tại `http://localhost:5180`, trình duyệt tự mở; `start.bat` bật sẵn `STUDIO_ALLOW_LOCAL_PATHS=1` và `STUDIO_ALLOW_PRIVATE_AI=1`.

Chạy thủ công (không qua `start.bat`):

```bat
cd /d <thu-muc-study-studio>
node server.js
```

Đổi cổng: `set PORT=5181 && node server.js`. Máy chủ chỉ nghe `127.0.0.1`; đổi bằng `HOST` nếu muốn truy cập trong LAN.

### 3.3. Linux / macOS

```bash
git clone <URL-repo> study-studio && cd study-studio
chmod +x setup.sh start.sh        # nếu cần
./setup.sh                        # tạo .venv + cài pymupdf (một lần)
./start.sh                        # http://localhost:5180
```

Hoặc thủ công:

```bash
python3 -m venv .venv && .venv/bin/pip install pymupdf==2.3
sudo apt install tesseract-ocr tesseract-ocr-eng   # Ubuntu/Debian, nếu cần OCR PDF scan
node server.js
```

Trên Ubuntu/Debian nếu `python3 -m venv` báo thiếu gói: `sudo apt install python3 python3-venv`.

### 3.4. Docker

```bash
docker build -t study-studio .
docker run -d --name study-studio -p 8080:8080 \
  -v study_data:/data \
  -e STUDIO_ADMIN_EMAIL=admin@example.com \
  -e STUDIO_ADMIN_PASSWORD='MatKhauManh123!' \
  -e STUDIO_ADMIN_NAME='Tên bạn' \
  study-studio
```

Mở `http://localhost:8080`. Ảnh Docker **không chứa** `data/` (không kèm tài liệu/bản quyền); dữ liệu nằm trên volume `study_data` → `/data`. Nếu không đặt `STUDIO_ADMIN_*`, lần đầu mở web sẽ hiện trang **Thiết lập** để tự tạo quản trị.

### 3.5. Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `5180` (Docker/Fly: `8080`) | Cổng HTTP |
| `HOST` | `127.0.0.1` (Docker/Fly: `0.0.0.0`) | Địa chỉ lắng nghe |
| `STUDIO_DATA_DIR` | `./data` (Docker/Fly: `/data`) | Thư mục chứa `study.db`, `docs/`, `uploads/`, `backups/` |
| `STUDIO_ADMIN_EMAIL` | (trống) | Email quản trị đầu tiên — chỉ dùng khi DB chưa có tài khoản nào |
| `STUDIO_ADMIN_PASSWORD` | (trống) | Mật khẩu quản trị đầu tiên (≥ 8 ký tự) |
| `STUDIO_ADMIN_NAME` | (trống) | Tên hiển thị của quản trị đầu tiên |
| `STUDIO_INVITE_ONLY` | `1` | `1` = chỉ đăng ký bằng mã mời |
| `STUDIO_MAX_DOCS` | `10` | Số tài liệu tối đa mỗi tài khoản |
| `STUDIO_USER_QUOTA_MB` | `1024` | Tổng dung lượng tài liệu tối đa mỗi tài khoản (MB) |
| `STUDIO_ALLOW_LOCAL_PATHS` | `0` (`start.bat`/`start.sh`: `1`) | Cho phép **Nhập từ đường dẫn** trên ổ đĩa máy chủ — **không bật** trên web công khai |
| `STUDIO_ALLOW_PRIVATE_AI` | `0` (`start.bat`/`start.sh`: `1`) | Cho phép Base URL AI trỏ tới localhost/mạng nội bộ (Ollama) — để `0` trên web công khai để chặn SSRF |
| `COOKIE_SECURE` | `auto` | `auto` tự thêm cờ `Secure` khi request là HTTPS; `1`/`0` để ép buộc/tắt |
| `STUDY_DEBUG_CLEAN` | (trống) | `1` để in log đối chiếu tiêu đề khi dựng lại tài liệu có lớp Markdown sạch |

---

## 4. Lần đầu sử dụng: tạo quản trị & đăng nhập

1. Mở ứng dụng (`http://localhost:5180` hoặc URL Fly).
2. Nếu hệ thống **chưa có tài khoản nào** (và không đặt `STUDIO_ADMIN_*`), trình duyệt hiện trang **“Thiết lập không gian học của bạn”**:
   - nhập Tên hiển thị, Email quản trị, Mật khẩu (≥ 8 ký tự) và nhập lại mật khẩu;
   - bấm **Tạo tài khoản quản trị** → tự động đăng nhập vào **Tổng quan**.
3. Nếu nâng cấp từ bản một người dùng cũ: dữ liệu cũ trong `data/study.db` (tài liệu đã nạp, cài đặt, kế hoạch…) được **tự động chuyển cho quản trị đầu tiên** này.
4. **Đăng xuất**: bấm nút đăng xuất cạnh tài khoản ở cuối thanh bên (trên mobile: mở menu ☰ → cuối drawer).
5. **Đăng nhập lại**: trang “Chào mừng trở lại” → email + mật khẩu. Quên mật khẩu: nhờ quản trị đặt lại (mục 6).
6. **Người dùng mới**: chỉ đăng ký được bằng **mã mời** — bấm **“Đăng ký bằng mã mời”** ở trang đăng nhập, nhập tên, email, mã mời (không phân biệt hoa/thường), mật khẩu.

> **Bảo vệ tài khoản**: mật khẩu băm scrypt, phiên đăng nhập 30 ngày lưu trong SQLite; đổi/đặt lại mật khẩu sẽ đăng xuất các phiên cũ. Trên bản web công khai, hãy tạo quản trị **ngay sau khi deploy** để không ai khác chiếm trang Thiết lập.

---

## 5. Hướng dẫn người học (từng màn hình)

### 5.1. Tổng quan

- Thẻ **Tiếp tục đọc**: tài liệu đang đọc dở, thanh tiến độ, nút đọc tiếp; nếu chưa có tài liệu sẽ mời tải tài liệu đầu tiên.
- Vòng **mục tiêu thời gian tuần** + 4 ô số liệu (thời gian học, lượt ôn, thẻ đã tạo, ngày học liên tiếp…).
- Biểu đồ **thời gian học 7 ngày**.
- **Nhiệm vụ hôm nay**: checklist việc cần làm (đọc theo kế hoạch, ôn thẻ đến hạn, làm quiz…).
- Panel **cần ôn tập hôm nay**: xem trước flashcard và tự đánh giá nhanh **Lại / Khó / Tốt / Dễ** (ghi thẳng vào SM-2).
- **Mục tiêu tuần** (thời gian học, lượt ôn, ngày học) và **ghi chú gần đây**.

### 5.2. Thư viện của bạn

- Vào **Thư viện của bạn** → **Tải tài liệu lên** (hoặc kéo thả tệp vào trang).
- Định dạng: **PDF** (bản có lớp văn bản trích xuất ngay; bản scan tự OCR bằng Tesseract), **DOCX**, **EPUB**, **TXT**, **MD**. Tệp tối đa 2 GB; hạn mức mặc định 10 tài liệu / 1.024 MB mỗi tài khoản.
- Đặt được **tên hiển thị** và **mã tài liệu** (chữ thường, số, `-`, `_`; dùng cho URL và bản sao lưu).
- Sau khi tải lên, một hộp thoại theo dõi tiến độ: nhận tệp → trích xuất/OCR → dựng mục lục & chỉ mục tìm kiếm → **Sẵn sàng**. Có thể đóng hộp thoại, tác vụ vẫn chạy nền và tự khôi phục nếu máy chủ khởi động lại.
- Mỗi thẻ tài liệu có **Chi tiết**: xem trạng thái, số trang, mục lục rút gọn, **đổi tên**, **dựng lại mục lục**, **xử lý lại**, **xoá tài liệu** (xoá cả tệp đã tải lên).
- **Nhập từ đường dẫn** (chỉ khi chạy cục bộ với `STUDIO_ALLOW_LOCAL_PATHS=1`): nhập tệp đã có sẵn trên ổ đĩa, không cần copy lên; tệp gốc không bị xoá khi xoá tài liệu.

### 5.3. Đọc tài liệu

- Mở tài liệu từ thẻ trong Thư viện hoặc nút **Đọc tiếp** ở Tổng quan.
- **3 chế độ**: **Chia đôi** (văn bản + ảnh trang gốc), **Văn bản**, **Ảnh trang**.
- **Cỡ chữ**: nút tăng/giảm (hoặc cài mặc định trong Cài đặt).
- **Mục lục** bên trái: lọc nhanh theo tên mục, bấm để nhảy tới trang.
- **Bôi đen đoạn văn** để đánh dấu 6 màu hoặc thêm ghi chú cho đoạn chọn.
- Tab **Trang này**: danh sách đánh dấu, ghi chú, bookmark của trang; thêm **ghi chú trang**, **bookmark trang**, đánh dấu **đã đọc**.
- Bảng trong tài liệu được dựng thành bảng HTML; ảnh trang phóng to được.
- Chuyển trang: nút trên thanh công cụ hoặc phím `←` / `→` (khi không gõ trong ô nhập).

### 5.4. Thẻ ghi nhớ

- **Thẻ ghi nhớ** → tạo thẻ thủ công (mặt trước/mặt sau, gắn tài liệu & trang nguồn).
- **Gợi ý thẻ tự động**: quét định nghĩa/khái niệm trong tài liệu, chọn hàng loạt để thêm nhanh.
- Tìm kiếm, lọc theo tài liệu/trạng thái, sửa, **tạm ẩn**, **đặt lại** lịch ôn, xoá.

### 5.5. Ôn tập thẻ (SM-2)

- Vào **Ôn tập**: hàng đợi gồm thẻ **đến hạn** + thẻ **mới** (giới hạn mỗi ngày trong Cài đặt).
- `Space` để lật đáp án; `1` Lại, `2` Khó, `3` Tốt, `4` Dễ để tự chấm.
- Cuối phiên có tổng kết: số thẻ đã ôn, tỷ lệ nhớ, thẻ đến hạn ngày mai.
- Lịch ôn được tính theo thuật toán **SM-2** (lặp lại ngắt quãng).

### 5.6. Kiểm tra (Quiz)

- Chọn tài liệu, mục cụ thể hoặc toàn tài liệu, số câu → bắt đầu.
- `1`–`4` chọn đáp án, `Enter` sang câu tiếp; có giải thích và liên kết trang nguồn.
- Kết thúc: xem lại câu sai, lưu kết quả vào Thống kê, tạo thẻ từ câu sai, làm đề mới.

### 5.7. Kế hoạch học

- Lập lộ trình đọc: tài liệu, ngày bắt đầu, ngày mục tiêu, phút mỗi ngày, số ngày học mỗi tuần.
- Xem trước lịch, danh sách trang cần đọc **hôm nay**, tiến độ tổng; chỉnh sửa hoặc xoá kế hoạch.

### 5.8. Ghi chú & đánh dấu

- Gom toàn bộ đánh dấu, ghi chú, bookmark; lọc theo tài liệu/loại/màu, tìm kiếm, sắp xếp.
- Sửa, xoá, **sao chép danh sách dưới dạng Markdown**, mở nhanh trang trong trình đọc.

### 5.9. Thống kê

- Thời gian học, lượt ôn, thẻ mới, quiz, trang đã đọc; biểu đồ nhiệt hoạt động (3 tháng / 6 tháng / 1 năm / tất cả).
- Phân bố thẻ theo mức thành thạo, chất lượng ghi nhớ, 30 ngày gần nhất, bảng theo từng tài liệu.

### 5.10. Tìm kiếm toàn văn

- `Ctrl+K` hoặc mở **Tìm kiếm**: tìm trong mọi tài liệu **của riêng bạn** bằng chỉ mục **FTS5**, tô sáng từ khoá, lọc theo tài liệu, tuỳ chọn bỏ trang phụ (bìa, mục lục, thuật ngữ...).

### 5.11. Gia sư AI (tuỳ chọn)

1. **Cài đặt → Gia sư AI**: nhập **Base URL** (ví dụ `https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, hoặc Ollama cục bộ `http://localhost:11434/v1` khi chạy local), **Model**, **API key** (có nút ẩn/hiện; Ollama có thể để trống), **Temperature** (khuyến nghị 0.2).
2. Bấm **Kiểm tra kết nối** → **Lưu cài đặt**.
3. Mở **Gia sư AI**, chọn phạm vi tài liệu, bật **Tra cứu tài liệu (RAG)** để câu trả lời kèm trích dẫn số trang; xem **Nguồn trích dẫn**, đổi tên/xoá/tạo mới hội thoại.
4. Không cấu hình AI vẫn dùng được toàn bộ tính năng còn lại. API key lưu riêng theo tài khoản trong DB, **không** xuất kèm bản sao lưu; trên bản web, Base URL nội bộ/localhost bị chặn (SSRF).

### 5.12. Cài đặt & Tài khoản

- **Tài khoản**: xem tên/email/vai trò, **đổi mật khẩu** (nhập mật khẩu hiện tại + mật khẩu mới ≥ 8 ký tự; các thiết bị khác tự đăng xuất).
- **Học tập**: tên hiển thị, số thẻ mới mỗi ngày, số câu quiz mặc định, chế độ đọc mặc định, cỡ chữ đọc.
- **Giao diện**: Sáng / Tối / Theo hệ thống.
- **Sao lưu & khôi phục**: **Xuất bản sao lưu (.json)** tải về dữ liệu học của riêng bạn (ghi chú, thẻ, lịch sử ôn, tiến độ đọc, kế hoạch, quiz, hội thoại AI, cài đặt); **Nhập bản sao lưu…** để khôi phục cho các tài liệu đã có trong thư viện. Tệp hỏng/sai định dạng báo lỗi rõ ràng và không thay đổi dữ liệu.

### 5.13. Phím tắt nhanh

| Phím | Ở đâu | Tác dụng |
|---|---|---|
| `Ctrl+K` | Mọi nơi | Đưa con trỏ vào ô tìm kiếm toàn văn |
| `←` / `→` | Trình đọc | Trang trước / trang sau |
| `Space` | Ôn thẻ | Lật đáp án |
| `1` `2` `3` `4` | Ôn thẻ | Lại / Khó / Tốt / Dễ |
| `1`–`4` | Quiz | Chọn đáp án |
| `Enter` | Quiz | Sang câu tiếp |

---

## 6. Hướng dẫn quản trị viên

Chỉ tài khoản có vai trò `admin` mới thấy mục **Quản trị** trong thanh bên (người dùng thường mở `#/admin` sẽ thấy thông báo không có quyền; API trả `403`).

### 6.1. Tạo mã mời đăng ký

1. **Quản trị → Mã mời đăng ký**.
2. Điền:
   - **Email được phép** (tuỳ chọn): nếu nhập, chỉ email đó đăng ký được với mã này;
   - **Ghi chú** (tuỳ chọn): ví dụ “Lớp PMP tháng 12”;
   - **Hiệu lực**: 1 / 3 / 7 / 14 / 30 ngày (mặc định 14).
3. Bấm **Tạo mã mời** → mã dạng `XXXX-XXXX` được hiển thị và **tự động sao chép** vào bộ nhớ tạm; gửi mã cho người học.
4. Mỗi mã **dùng một lần**. Bảng mã mời hiển thị trạng thái **Hiệu lực / Đã dùng / Hết hạn**; mã chưa dùng có nút **thu hồi** (xoá) — mã đã thu hồi không thể đăng ký.
5. Hết hạn tuỳ chỉnh trong API: 1–90 ngày (giao diện chọn 1–30 ngày).

### 6.2. Quản lý người dùng

Bảng **Người dùng** hiển thị: tên/email, vai trò, số tài liệu + dung lượng + số phiên đang đăng nhập, ngày tham gia/lần đăng nhập cuối, trạng thái. Thao tác trên từng người dùng (trừ chính bạn):

| Thao tác | Kết quả |
|---|---|
| **Khoá tài khoản** | Thu hồi mọi phiên ngay lập tức; người dùng không đăng nhập được cho tới khi mở khoá. Dữ liệu vẫn giữ nguyên. |
| **Mở khoá** | Người dùng đăng nhập lại bình thường. |
| **Đặt lại mật khẩu** | Nhập mật khẩu mới (≥ 8 ký tự) hoặc **để trống để hệ thống tự sinh mật khẩu tạm**; hộp thoại hiển thị mật khẩu mới kèm nút sao chép. Mọi phiên cũ bị đăng xuất. Người dùng nên đổi lại trong **Cài đặt → Tài khoản**. |
| **Xoá người dùng** | Xoá vĩnh viễn tài khoản cùng toàn bộ tài liệu, tệp tải lên, ghi chú, thẻ, lịch sử ôn, kế hoạch, quiz, hội thoại AI. Không thể hoàn tác. |

**Quy tắc an toàn**: không thể tự khoá/tự xoá chính mình (đổi mật khẩu trong Cài đặt) và không thể khoá/xoá **quản trị viên cuối cùng** của hệ thống.

Bản thân quản trị viên **không** xem được tài liệu, ghi chú, thẻ hay hội thoại của người dùng khác — chỉ thấy số liệu tổng hợp (số tài liệu, dung lượng, phiên đăng nhập).

### 6.3. Thống kê hệ thống

4 ô đầu trang Quản trị: **Người dùng** (tổng, số quản trị, số đã khoá), **Mã mời đang hiệu lực** (kèm số mã đã dùng), **Tài liệu trong hệ thống** (kèm số phiên đăng nhập), **Dung lượng tài liệu**.

### 6.4. Hạn mức & cấu hình

- Mặc định mỗi tài khoản: **10 tài liệu**, **1.024 MB** tổng dung lượng tệp tải lên. Đổi bằng `STUDIO_MAX_DOCS`, `STUDIO_USER_QUOTA_MB` (khởi động lại máy chủ để áp dụng).
- Khi vượt hạn mức, API tải lên trả lỗi rõ ràng (HTTP 409/413 kèm thông báo) và không ghi tệp.

### 6.5. Quy trình cấp tài khoản cho một lớp học

1. Quản trị tạo mã mời (có thể gắn email từng người hoặc để mở) và gửi kèm link ứng dụng + hướng dẫn ngắn: *“Bấm Đăng ký bằng mã mời → nhập tên, email, mã mời, mật khẩu ≥ 8 ký tự → tải tài liệu của bạn lên Thư viện của bạn.”*
2. Người học tự đăng ký và tự tải tài liệu **của họ** lên (không chia sẻ thư viện).
3. Khi lớp kết thúc hoặc cần thu hồi quyền: **Quản trị → Người dùng → Khoá** (giữ dữ liệu) hoặc **Xoá** (xoá dữ liệu).

---

## 7. Đưa lên Internet (Fly.io)

Kiến trúc: **1 máy ảo Fly** (`shared-cpu-1x`, 1 GB RAM, region `sin`) + **1 volume** `study_data` (3 GB) gắn vào `/data`; HTTPS do Fly cấp (`https://<ten-app>.fly.dev`). Chi tiết và xử lý sự cố xem thêm [`DEPLOY.md`](DEPLOY.md).

### 7.1. Chuẩn bị

1. Tài khoản Fly.io đã thêm thẻ thanh toán (Free plan tặng $5 usage/tháng sau khi thêm thẻ).
2. Cài `flyctl`:
   - Windows PowerShell: `iwr https://fly.io/install.ps1 -useb | iex` (mở terminal mới để có lệnh `fly`).
   - macOS/Linux: `curl -L https://fly.io/install.sh | sh`.
3. Đăng nhập: `fly auth login`.

### 7.2. Deploy lần đầu

Trong thư mục dự án, sửa dòng `app = "..."` trong `fly.toml` thành **tên duy nhất toàn cầu** (chữ thường, số, dấu gạch ngang), rồi:

```powershell
fly apps create <ten-app> --org personal
fly volumes create study_data --region sin --size 3 --yes
fly deploy --ha=false --yes
```

- `--ha=false`: chỉ tạo **1 máy** (volume của Fly chỉ gắn được cho một máy; SQLite nằm trên volume đó).
- Muốn web sẵn sàng đăng nhập ngay, đặt trước tài khoản quản trị đầu tiên bằng secrets (khuyến nghị dùng mật khẩu mạnh, không lưu vào mã nguồn):

  ```powershell
  fly secrets set STUDIO_ADMIN_EMAIL="ban@example.com" STUDIO_ADMIN_PASSWORD="MatKhauManh123!" STUDIO_ADMIN_NAME="Tên bạn"
  ```

  Nếu không đặt, lần đầu mở web sẽ hiện trang **Thiết lập** để tự tạo quản trị (hãy làm ngay sau khi deploy để tránh người khác chiếm).

### 7.3. Kiểm tra sau deploy

```powershell
fly status
fly logs
curl https://<ten-app>.fly.dev/api/health
curl https://<ten-app>.fly.dev/api/auth/state
```

- `/api/health` trả `{"ok":true,...}`; Fly health check chuyển `passing`.
- `/api/auth/state` trả `needsSetup: true` (nếu chưa có tài khoản) và `features.localPaths: false` (đúng — bản web không cho nhập đường dẫn máy chủ).
- Mở `https://<ten-app>.fly.dev`, tạo quản trị (nếu chưa đặt secrets) → **Quản trị** → tạo mã mời.

### 7.4. Cập nhật phiên bản

```powershell
fly deploy --ha=false
```

Dữ liệu trong volume `/data` được giữ nguyên. Nếu đổi kích thước máy trong `fly.toml` (`[[vm]]`), `fly deploy` sẽ áp dụng. Nâng RAM không cần deploy lại cũng được: `fly scale memory 2048` (hoặc sửa `fly.toml`).

### 7.5. Sao lưu & khôi phục

- **Snapshot tự động**: Fly snapshot volume hằng ngày (giữ theo `snapshot_retention`, đang đặt 7 ngày trong `fly.toml`/volume). Xem trong Fly Console → Volumes → `study_data` → Snapshots.
- **Snapshot SQLite nhất quán** khi đang chạy:

  ```powershell
  fly ssh console --app <ten-app> -C "node /app/scripts/backup.js"
  # in ra đường dẫn, ví dụ /data/backups/study-2026-12-19T05-25-09.db
  fly ssh sftp get /data/backups/<ten-file>.db .\study-backup.db --app <ten-app>
  ```

- **Khôi phục từ snapshot Fly**: tạo volume mới từ snapshot rồi gắn cho máy (xem Fly docs “Restore volumes from snapshots”/`fly volumes create --snapshot-id`), hoặc tạo máy mới trỏ tới volume đó.
- **Người dùng** cũng tự xuất/nhập bản sao lưu JSON trong **Cài đặt** (không gồm tệp tài liệu và API key).

### 7.6. Chi phí & nâng cấp (giá tham khảo 12/2026)

| Khoản | Giá |
|---|---|
| Máy `shared-cpu-1x`, 1 GB RAM chạy liên tục | ~$6,70/tháng |
| Volume 3 GB | ~$0,45/tháng |
| Băng thông ra (Singapore) | ~$0,04/GB (nhóm học nhỏ dùng rất ít) |
| **Tổng** | **~$7,2/tháng** — trừ $5 Free plan usage/tháng (sau khi thêm thẻ) còn **~$2,2/tháng** |

- Tiết kiệm hơn: đổi `memory = "512mb"` trong `fly.toml` (~$3,69/tháng máy → nằm trong $5 free), nhưng OCR tài liệu scan lớn có thể chậm/hết RAM — khuyến nghị giữ 1 GB.
- Tăng dung lượng: `fly volumes extend <volume-id> --size 10` (chỉ tăng được, không giảm).
- **Không** tăng `fly scale count` khi còn dùng SQLite trên một volume — volume Fly không gắn đồng thời nhiều máy. Muốn scale ngang: chuyển sang Postgres + object storage + worker OCR riêng.
- Dừng hẳn để không tốn phí: `fly apps destroy <ten-app>` và kiểm tra/xoá volume `study_data` trong Fly Console (xoá volume là **mất toàn bộ dữ liệu** — sao lưu trước).
- Tên miền riêng: Fly Console → Certificates → Add certificate cho domain của bạn, trỏ bản ghi DNS theo hướng dẫn.

---

## 8. Cập nhật mã nguồn từ GitHub

### Trên máy phát triển (lần đầu)

```bash
git init -b main                 # nếu repo chưa có sẵn từ GitHub
git add .
git commit -m "Study Studio v1.0.0: multi-user, invite-only, Docker/Fly"
git remote add origin https://github.com/<tai-khoan>/<repo>.git
git push -u origin main
```

Nếu đã tạo repo trước trên GitHub (có README): `git clone https://github.com/<tai-khoan>/<repo>.git`, sao chép mã nguồn vào (trừ `data/`, `.venv/`), rồi commit & push.

> `data/` (database, tài liệu người dùng, tài liệu có bản quyền), `.venv/`, `.env`, `.agents/` đã nằm trong `.gitignore` — **không bao giờ** bị đẩy lên GitHub. Đừng dùng `git add -f data/`.

### Trên máy khác

```bash
git clone https://github.com/<tai-khoan>/<repo>.git
cd <repo>
setup.bat        # Windows (hoặc ./setup.sh trên Linux/macOS)
start.bat        # hoặc ./start.sh / node server.js
```

Dữ liệu của bạn nằm trong `data/` (không theo repo) — sao chép sang nếu muốn mang dữ liệu theo.

### Cập nhật bản đang chạy

- Cục bộ: `git pull` → chạy lại `start.bat` (schema DB tự nâng cấp khi khởi động).
- Fly.io: `git pull` → `fly deploy --ha=false`.
- Lớp GitHub Actions không bắt buộc; nếu muốn tự động deploy khi push `main`, tạo workflow dùng `superfly/flyctl-actions/setup-flyctl` với secret `FLY_API_TOKEN` (`fly tokens create deploy`).

---

## 9. Bảo mật, quyền riêng tư & bản quyền

### 9.1. Cơ chế bảo mật đã có

- **Mật khẩu**: băm **scrypt** với muối ngẫu nhiên riêng từng tài khoản; mật khẩu tối thiểu 8 ký tự; phản hồi đăng nhập không tiết lộ email có tồn tại hay không.
- **Phiên**: token ngẫu nhiên 256-bit, chỉ lưu **hash SHA-256** trong SQLite; cookie `ss_session` có `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` khi HTTPS (`COOKIE_SECURE=auto`), hạn 30 ngày; đăng xuất thu hồi phiên; khoá/đổi/đặt lại mật khẩu thu hồi mọi phiên cũ.
- **CSRF**: mọi `POST`/`PATCH`/`DELETE` (trừ đăng nhập/đăng ký/setup) yêu cầu header `X-CSRF-Token` khớp token của phiên; thiếu/sai → `403`.
- **Rate limit**: giới hạn số lần đăng nhập/đăng ký/đổi mật khẩu… theo IP (ưu tiên `Fly-Client-IP`, không tin phần tử đầu `X-Forwarded-For` do client có thể giả mạo) và theo tài khoản.
- **Phân quyền dữ liệu**: mọi truy vấn tài liệu, trang, ảnh, ghi chú, thẻ, ôn tập, quiz, kế hoạch, tìm kiếm, thống kê, chat, AI, xuất/nhập đều lọc theo `user_id` của phiên. Tài liệu trùng ID giữa các user bị từ chối; xuất/nhập bản sao lưu tự đổi mã ID.
- **Tệp tải lên**: lưu theo tên ngẫu nhiên do máy chủ sinh, kiểm tra loại tệp/kích thước/hạn mức; chỉ chủ sở hữu tải được nội dung/ảnh trang.
- **Quản trị**: không đọc được tài liệu người khác; không tự khoá/tự xoá; bảo vệ quản trị viên cuối cùng.
- **SSRF**: Base URL AI được kiểm tra, chặn localhost/mạng nội bộ/link-local và redirect nội bộ (trừ khi bật `STUDIO_ALLOW_PRIVATE_AI=1` cục bộ).
- **Header bảo mật**: CSP (`default-src 'self'`…), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, HSTS khi HTTPS.
- **Không có dependency npm** → không có chuỗi cung ứng npm; không CDN/font ngoài.

### 9.2. Lưu ý vận hành

- Dùng **HTTPS** khi đưa lên Internet (Fly tự lo); không chia sẻ URL công khai khi chưa tạo xong quản trị.
- Đặt mật khẩu quản trị mạnh, không đưa secrets vào repo/`fly.toml`.
- API key AI lưu dạng văn bản trong SQLite trên volume — bảo vệ máy chủ/volume; không nằm trong tệp xuất bản sao lưu.
- Sao lưu định kỳ (mục 7.5). Volume Fly được mã hoá, snapshot giữ 7 ngày.
- Chỉ bật `STUDIO_ALLOW_LOCAL_PATHS=1` khi chạy cục bộ.

### 9.3. Bản quyền tài liệu

Kho mã nguồn này **không kèm** bất kỳ tài liệu có bản quyền nào (ví dụ PMBOK® Guide). Mỗi người dùng chỉ nên tải lên tài liệu mà họ có quyền sử dụng; không chia sẻ/phát hành lại tài liệu có bản quyền cho người khác khi chưa được phép.

---

## 10. Kiến trúc & API

### 10.1. Thành phần

```
Trình duyệt (SPA thuần ES modules, Drafting Desk CSS, không font/CDN ngoài)
   │  fetch + cookie ss_session + X-CSRF-Token
   ▼
server.js (Node http, không framework)
   ├─ lib/auth.js       scrypt, phiên, CSRF, rate limit, mã mời, quản trị người dùng
   ├─ lib/db.js         node:sqlite, schema v2, user_settings/user_daily, adoptLegacyData
   ├─ lib/study.js      dashboard, thẻ, ôn SM-2, quiz, kế hoạch, thống kê (theo user_id)
   ├─ lib/search.js     FTS5 (lọc theo user_id) + fallback LIKE
   ├─ lib/ai.js         OpenAI-compatible + RAG, validateBaseUrl chống SSRF
   ├─ lib/jobs.js       hàng đợi nền → ingest.py → lib/build-doc.js
   └─ lib/extract.js, lib/srs.js, lib/build-doc.js
Data: data/ (hoặc STUDIO_DATA_DIR) = study.db + docs/<id>/ + uploads/ + backups/
```

### 10.2. Bảng dữ liệu chính (SQLite)

`users`, `sessions`, `invites`, `plans(user_id PK)`, `user_settings(user_id, key)`, `user_daily(user_id, day, doc_id)`, `docs(user_id)`, `annotations(user_id)`, `cards(user_id)`, `reviews(user_id)`, `page_progress(user_id)`, `quiz_attempts(user_id)`, `chats(user_id)`, `settings` (khoá theo user), `meta`.

### 10.3. API chính (JSON, `/api/*`)

| Nhóm | Endpoint tiêu biểu | Quyền |
|---|---|---|
| Công khai | `GET /api/health`, `GET /api/auth/state`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/register` | Không cần phiên |
| Tài khoản | `GET /api/auth/me`, `POST /api/auth/logout`, `POST /api/auth/change-password` | Phiên |
| Khởi động | `GET /api/bootstrap` (user, features, settings, docs, limits) | Phiên |
| Quản trị | `GET /api/admin/overview`; `GET/POST /api/admin/invites`; `DELETE /api/admin/invites/:code`; `GET /api/admin/users`; `PATCH/DELETE /api/admin/users/:id`; `POST /api/admin/users/:id/reset-password` | Admin |
| Cài đặt | `GET/PUT /api/settings` | Phiên |
| Tài liệu | `POST /api/docs/import?filename=&title=&id=` (stream bytes), `POST /api/docs/register` (chỉ local), `GET /api/docs/:id` (+ `/pages/:n`, `/images/:n`, `/outline`, `/text`…), `POST /api/docs/:id/rename|rebuild|reprocess`, `DELETE /api/docs/:id` | Chủ sở hữu |
| Học tập | `/api/annotations`, `/api/progress`, `/api/cards`, `/api/review/queue|answer`, `/api/quiz/...`, `/api/plan`, `GET /api/dashboard`, `GET /api/stats`, `GET /api/search` | Phiên (lọc `user_id`) |
| AI | `/api/chats` (CRUD) + `POST /api/ai/chat` (SSE streaming) | Phiên |
| Dữ liệu | `GET /api/export`, `POST /api/import` | Phiên |

Mọi phản hồi lỗi có dạng `{"error": "thông báo tiếng Việt"}` kèm HTTP status phù hợp (`400`, `401`, `403`, `404`, `409`, `413`, `429`).

---

## 11. Xử lý sự cố (FAQ)

| Hiện tượng | Nguyên nhân / Cách xử lý |
|---|---|
| `Cổng 5180 đang được sử dụng` | Đóng chương trình chiếm cổng, hoặc chạy `set PORT=5181 && node server.js` (Windows) / `PORT=5181 node server.js` rồi mở `http://localhost:5181` |
| `start.bat` báo không tìm thấy Node.js | Cài Node.js ≥ 22 từ <https://nodejs.org/> (đảm bảo `node -v` chạy được trong cmd) rồi mở lại |
| `setup.bat` báo không tìm thấy Python | Cài Python 3.11+ (tick “Add python.exe to PATH”). Không có Python vẫn chạy được máy chủ, nhưng không thêm được tài liệu mới |
| `setup.bat` cài pymupdf lỗi | Kiểm tra mạng/proxy, chạy lại; hoặc tự cài: `.venv\Scripts\python.exe -m pip install pymupdf==2.3` |
| Tài liệu PDF scan báo lỗi OCR | Cài Tesseract OCR 5 kèm `eng.traineddata`; nếu cài ở thư mục khác, đặt `TESSDATA_PREFIX` trỏ tới thư mục `tessdata` |
| Tài liệu mới kẹt ở “Đang xử lý” | Xem log cửa sổ máy chủ (`fly logs` trên Fly); kiểm tra `.venv` có `pymupdf`, tệp có bị hỏng/không hỗ trợ; thử **Xử lý lại** trong Chi tiết tài liệu |
| Mở web lần đầu hiện trang “Thiết lập không gian học của bạn” | Bình thường khi chưa có tài khoản nào (hoặc chưa đặt `STUDIO_ADMIN_*`). Tạo quản trị đầu tiên tại đây |
| Quên mật khẩu / không đăng nhập được | Nhờ quản trị vào **Quản trị → Người dùng → Đặt lại mật khẩu** (để trống để sinh mật khẩu tạm) → đăng nhập và đổi lại trong **Cài đặt → Tài khoản** |
| Người dùng mới không đăng ký được | Đăng ký là invite-only: quản trị tạo mã mời trong **Quản trị → Mã mời đăng ký**; kiểm tra mã còn hiệu lực, chưa dùng và đúng email nếu đã gắn email |
| “Tài khoản đã bị khoá” | Liên hệ quản trị để mở khoá trong **Quản trị → Người dùng** |
| “Tài khoản không có quyền truy cập trang quản trị” | Chỉ tài khoản vai trò `admin` mới vào được; tài khoản thường không thấy mục Quản trị |
| Tải lên báo vượt hạn mức | Đã đủ `STUDIO_MAX_DOCS` tài liệu hoặc `STUDIO_USER_QUOTA_MB` MB. Xoá bớt tài liệu hoặc tăng biến môi trường |
| Không thấy nút “Nhập từ đường dẫn” | Đúng thiết kế trên bản web (`STUDIO_ALLOW_LOCAL_PATHS=0`). Chạy cục bộ bằng `start.bat`/`start.sh` để dùng |
| Gia sư AI báo kết nối thất bại | Kiểm tra Base URL (thường kết thúc `/v1`), model, API key, mạng; dùng **Kiểm tra kết nối** để xem lỗi. Trên bản web, URL `localhost`/mạng nội bộ bị chặn — hãy dùng nhà cung cấp AI trên Internet |
| Gia sư AI bị chặn Base URL | Đây là bảo vệ SSRF. Trên Fly giữ nguyên; chỉ bật `STUDIO_ALLOW_PRIVATE_AI=1` khi chạy cục bộ với Ollama |
| `fly deploy` báo tên app đã tồn tại | Đổi `app` trong `fly.toml` sang tên khác duy nhất toàn cầu |
| Fly lỗi thiếu volume / mount | Chạy `fly volumes create study_data --region sin --size 3 --yes --app <ten-app>` rồi deploy lại |
| Fly health check fail | Xem `fly logs`; kiểm tra `PORT=8080`, `HOST=0.0.0.0`, `STUDIO_DATA_DIR=/data` còn trong `fly.toml`/Dockerfile |
| Không đăng nhập được sau deploy | Kiểm tra secrets `STUDIO_ADMIN_EMAIL`/`STUDIO_ADMIN_PASSWORD`; nếu không đặt, mở web tạo trên trang Thiết lập |
| Muốn bắt đầu lại hoàn toàn (cục bộ) | Dừng máy chủ, xoá `data/study.db` (cùng `-wal`, `-shm`), chạy lại → trang Thiết lập xuất hiện lại |
| Muốn xoá dữ liệu trên Fly | Sao lưu trước; `fly apps destroy <ten-app>` + xoá volume `study_data` trong Fly Console |

---

## 12. Mở rộng

- **Thêm nhà cung cấp AI**: vẫn dùng giao thức tương thích OpenAI — chỉ cần đổi Base URL/Model trong Cài đặt.
- **Quên mật khẩu tự phục vụ**: có thể bổ sung gửi email đặt lại mật khẩu (cần dịch vụ SMTP/Resend…).
- **Quy mô lớn hơn**: chuyển SQLite sang Postgres (Fly Managed Postgres), tệp sang object storage (Tigris/R2/S3), tách worker OCR, thêm nhiều máy sau load balancer.
- **Tên miền riêng & thương hiệu**: gắn domain qua Fly Certificates; thay tên “Study Studio” trong `web/index.html`, `web/js/app.js`, `auth.js` nếu muốn.
- **Đóng góp**: tạo issue/pull request trên GitHub; giữ nguyên nguyên tắc **không thêm dependency npm** và **không commit `data/`**.

---

*Chúc bạn học hiệu quả! Nếu gặp lỗi ngoài danh sách trên, hãy mở issue trên GitHub kèm log máy chủ (`fly logs` hoặc cửa sổ `start.bat`) và mô tả các bước tái hiện.*
