# Study Studio

Workspace học tập cho tài liệu lớn như **PMBOK® Guide – Eighth Edition** (401 trang). Giao diện tiếng Việt, nội dung tài liệu giữ nguyên tiếng Anh.

- **Nhiều người dùng, riêng tư**: đăng nhập bằng email + mật khẩu, đăng ký **chỉ bằng mã mời** do quản trị viên tạo; mỗi tài khoản có thư viện tài liệu và dữ liệu học riêng (quản trị viên **không** đọc được tài liệu của người khác).
- Chạy được cả **trên máy** (offline, không cần `npm install`) lẫn **trên web** qua Docker / Fly.io — xem [`DEPLOY.md`](DEPLOY.md).
- Không dùng CDN hay font ngoài; dữ liệu không gửi đi đâu (trừ khi người dùng chủ động cấu hình Gia sư AI).
- Máy chủ Node.js + SQLite (FTS5) + giao diện web thuần ES modules.

> **Tài liệu:** [`HUONG-DAN.md`](HUONG-DAN.md) — hướng dẫn đầy đủ từ cài đặt, sử dụng hằng ngày cho người học & quản trị, đến triển khai và sao lưu · [`DEPLOY.md`](DEPLOY.md) — triển khai Fly.io · [`DESIGN.md`](DESIGN.md) — hệ thống thiết kế “Drafting Desk”.
>
> Kho mã nguồn **không kèm** `data/` hay bất kỳ tài liệu/bản quyền nào (như PMBOK). Mỗi người dùng tự tải tài liệu của mình lên sau khi đăng nhập.

## Khởi chạy nhanh (cục bộ)

**Windows**

1. Cài [Node.js ≥ 22](https://nodejs.org/) và (khuyến nghị, để thêm tài liệu PDF/scan) Python 3.11+ cùng [Tesseract OCR 5](https://github.com/UB-Mannheim/tesseract/wiki) có gói tiếng Anh (`eng`).
2. Nhấp đúp **`setup.bat`** (chỉ lần đầu) — tạo `.venv` và cài `pymupdf`.
3. Nhấp đúp **`start.bat`** — máy chủ chạy tại `http://localhost:5180` và trình duyệt tự mở. `start.bat` bật sẵn `STUDIO_ALLOW_LOCAL_PATHS=1` (nhập tài liệu từ đường dẫn trên ổ đĩa) và `STUDIO_ALLOW_PRIVATE_AI=1` (cho phép Ollama/localhost).
4. Hoặc chạy thủ công trong thư mục dự án:

   ```bat
   node server.js
   ```

   rồi mở `http://localhost:5180`.

**Linux / macOS**

```bash
python3 -m venv .venv && .venv/bin/pip install pymupdf==2.3   # một lần, nếu cần thêm tài liệu
./start.sh                                                    # hoặc: node server.js
```

**Lần đầu mở web**: trình duyệt hiện trang **“Thiết lập không gian học của bạn”** để tạo tài khoản quản trị đầu tiên. Sau đó, người dùng khác đăng ký bằng **mã mời** do quản trị tạo trong mục **Quản trị**. (Nâng cấp từ bản một người dùng cũ: dữ liệu trong `data/study.db` được tự động chuyển cho tài khoản quản trị đầu tiên.)

Dừng máy chủ: nhấn `Ctrl+C` trong cửa sổ đang chạy (hoặc đóng cửa sổ `start.bat`).

Đổi cổng khi cổng 5180 đang bận:

```bat
set PORT=5181 && node server.js
```

> Chỉ máy chủ lắng nghe trên `127.0.0.1` (máy cục bộ). Có thể đổi bằng biến môi trường `HOST` nếu thật sự cần truy cập trong mạng LAN.

## Yêu cầu môi trường

| Thành phần | Khi nào cần | Ghi chú |
|---|---|---|
| **Node.js ≥ 22** (đã chạy thử với Node 26) | Luôn cần | Dùng `node:sqlite`, `fetch`, `WebSocket` có sẵn; không cần `npm install` |
| **Python 3.11+ + `pymupdf`** trong `.venv` của dự án | Khi thêm tài liệu mới (PDF, DOCX, EPUB, TXT, MD) | `setup.bat` / `setup.sh` tạo `.venv`; `jobs.js` tự dùng `.venv\Scripts\python.exe` (Windows) hoặc `.venv/bin/python` (Linux/macOS), nếu không có sẽ gọi Python hệ thống |
| **Tesseract OCR 5** + `eng.traineddata` | Khi tài liệu PDF có trang scan | Tự dò `C:\Program Files\Tesseract-OCR\tessdata`, `/usr/share/tesseract-ocr/5/tessdata` hoặc biến `TESSDATA_PREFIX` |

Chỉ cần Node.js để đọc/học với tài liệu đã xử lý; Python + PyMuPDF + Tesseract chỉ dùng khi trích xuất tài liệu mới tải lên. Ảnh Docker production đã gói sẵn cả ba.

## Tính năng

- **Tổng quan** — “briefing desk” theo UX Pilot Direction 1 + 3: thẻ **Tiếp tục đọc** nổi bật (tiến độ + nút đọc tiếp), vòng **mục tiêu thời gian tuần**, 4 ô số liệu, biểu đồ **thời gian học 7 ngày**, **nhiệm vụ hôm nay** dạng checklist, panel **cần ôn tập hôm nay** với flashcard xem trước và 4 nút tự đánh giá nhanh (Lại/Khó/Tốt/Dễ — ghi nhận trực tiếp vào SM-2), **mục tiêu tuần** (thời gian học, lượt ôn thẻ, ngày học) và **ghi chú gần đây**.
- **Thư viện của bạn** — mỗi tài khoản có thư viện riêng tư: tải tài liệu lên (kéo thả hoặc chọn tệp, tối đa 2 GB) — hỗ trợ **PDF (kể cả bản scan, tự OCR), DOCX, EPUB, TXT, MD**. Khi chạy cục bộ còn có nút **Nhập từ đường dẫn** trên ổ đĩa (trên web công khai nút này bị ẩn). Theo dõi tiến độ trích xuất/OCR/dựng mục lục theo thời gian thực, xem chi tiết, mục lục rút gọn, đổi tên, dựng lại mục lục, xử lý lại, xoá tài liệu. Hạn mức mặc định: 10 tài liệu và 1.024 MB mỗi tài khoản (đổi bằng `STUDIO_MAX_DOCS`, `STUDIO_USER_QUOTA_MB`).
- **Đọc tài liệu** — 3 chế độ: **Chia đôi** (văn bản + ảnh trang), **Văn bản**, **Ảnh trang**; tăng/giảm cỡ chữ; mục lục có bộ lọc; tab **Trang này** (đánh dấu, ghi chú, bookmark của trang); đánh dấu đoạn văn 6 màu, thêm ghi chú cho đoạn chọn, ghi chú trang, bookmark trang, đánh dấu đã đọc; bảng được dựng dạng bảng HTML; điều hướng trang bằng nút hoặc phím `←` / `→`; phóng to ảnh trang.
- **Thẻ ghi nhớ** — tạo thẻ thủ công, **gợi ý thẻ tự động** từ định nghĩa/khái niệm trong tài liệu (thêm hàng loạt), tìm kiếm, lọc theo tài liệu/trạng thái, sửa, tạm ẩn, đặt lại, xoá.
- **Ôn tập thẻ** — hàng đợi thẻ đến hạn + thẻ mới theo giới hạn mỗi ngày, thuật toán **SM-2** (lặp lại ngắt quãng); lật đáp án bằng `Space`, tự đánh giá `1`–`4` (Lại / Khó / Tốt / Dễ); tổng kết phiên ôn.
- **Kiểm tra (Quiz)** — trắc nghiệm sinh tự động từ khái niệm; chọn tài liệu, mục cụ thể hoặc toàn tài liệu, số câu; phím `1`–`4` chọn đáp án, `Enter` sang câu tiếp; giải thích + liên kết trang nguồn; lưu kết quả vào thống kê; xem lại câu sai; tạo thẻ từ tài liệu; làm đề mới.
- **Kế hoạch học** — lập lộ trình đọc theo ngày (ngày bắt đầu, ngày mục tiêu, phút/ngày, số ngày học/tuần), xem trước lịch, danh sách trang cần đọc hôm nay, tiến độ tổng, chỉnh sửa/xoá kế hoạch.
- **Ghi chú & đánh dấu** — gom toàn bộ đánh dấu, ghi chú, bookmark; lọc theo tài liệu/loại/màu, tìm kiếm, sắp xếp, sửa, xoá, sao chép danh sách dưới dạng Markdown, mở nhanh trang trong tài liệu.
- **Thống kê** — thời gian học, lượt ôn, thẻ mới, quiz, trang đã đọc; biểu đồ nhiệt hoạt động (3 tháng / 6 tháng / 1 năm / tất cả); phân bố thẻ theo mức độ thành thạo; chất lượng ghi nhớ; 30 ngày gần nhất; bảng theo từng tài liệu.
- **Tìm kiếm toàn văn** — chỉ mục **FTS5** cục bộ, tô sáng từ khóa trong đoạn trích, lọc theo tài liệu, tuỳ chọn bỏ trang phụ (bìa, mục lục, thuật ngữ); nhấn `Ctrl+K` để tìm từ thanh trên cùng.
- **Gia sư AI (tuỳ chọn)** — trò chuyện với API tương thích OpenAI (OpenAI, Ollama, OpenRouter, Groq…), có **RAG**: tra cứu nội dung tài liệu trước khi trả lời, trích dẫn số trang, xem "Nguồn trích dẫn", lưu lịch sử hội thoại (đổi tên, xoá, tạo mới). Không cấu hình AI vẫn dùng được toàn bộ tính năng còn lại.
- **Cài đặt** — **Tài khoản** (email, vai trò, đổi mật khẩu); cấu hình AI riêng cho từng người dùng + nút **Kiểm tra kết nối**; tên hiển thị; số thẻ mới mỗi ngày; số câu quiz mặc định; chế độ đọc mặc định; cỡ chữ đọc; giao diện **Sáng / Tối / Theo hệ thống**; **xuất/nhập bản sao lưu JSON** (dữ liệu học của riêng bạn).
- **Quản trị** (chỉ vai trò `admin`) — thống kê hệ thống; tạo/thu hồi **mã mời đăng ký** (dùng một lần, có thể gắn email cụ thể, hạn 1–30 ngày); danh sách người dùng kèm dung lượng/thư viện; **khoá/mở khoá** tài khoản; **đặt lại mật khẩu** (tự sinh mật khẩu tạm nếu để trống); **xoá người dùng** (xoá luôn toàn bộ tài liệu và dữ liệu học của họ). Không thể tự khoá/tự xoá hay xoá quản trị viên cuối cùng.

### Mẹo thao tác nhanh

- `Ctrl+K`: đưa con trỏ vào ô tìm kiếm toàn văn ở thanh trên cùng.
- Ôn thẻ: `Space` lật đáp án, `1`–`4` chấm mức nhớ.
- Quiz: `1`–`4` chọn đáp án, `Enter` sang câu kế tiếp.
- Trình đọc: `←` / `→` chuyển trang trước/sau (khi không đang gõ trong ô nhập).
- Kéo thả tệp trực tiếp vào trang **Thư viện** để tải lên nhanh.

## Tuỳ chọn nâng cao: lớp văn bản sạch từ Markdown (kiểu PMBOK 8)

Cơ chế này dùng khi bạn có sẵn cả PDF gốc lẫn bản Markdown đã căn theo trang của **tài liệu thuộc quyền sở hữu của bạn** (ví dụ tài liệu bạn tự biên soạn). Kho mã nguồn **không kèm** dữ liệu PMBOK hay bất kỳ tệp có bản quyền nào; `data/` nằm trong `.gitignore` và `.dockerignore`.

Với một tài liệu `pmbok8` do bạn tự nạp trong `data/docs/pmbok8/`:

- `pages.jsonl` + `imgs/p0001.jpg …`: kết quả trích xuất/OCR từng trang (đã cache, không cần OCR lại).
- `clean_pages.jsonl`: bản Markdown sạch đã căn theo trang.
- Khi dựng tài liệu, `lib/build-doc.js` tự áp **lớp văn bản sạch** lên phần hiển thị, tìm kiếm và khái niệm; ảnh trang gốc và mục lục được giữ nguyên.

Tạo `clean_pages.jsonl` từ tệp Markdown gốc:

```bat
.venv\Scripts\python.exe tools\md_pages.py "duong-dan\TaiLieu.md" data\docs\<ma-tai-lieu>\clean_pages.jsonl
```

rồi vào **Thư viện → Chi tiết → Dựng lại mục lục** (hoặc `POST /api/docs/<ma-tai-lieu>/rebuild`). Bật `STUDY_DEBUG_CLEAN=1` khi chạy `node server.js` để xem thống kê đối chiếu tiêu đề OCR ↔ Markdown trong log.

Tài liệu thêm mới qua giao diện sẽ trích xuất qua `ingest.py` và dựng cấu trúc bằng heuristic chung (không cần Markdown overlay).

## Gia sư AI (tuỳ chọn)

1. Vào **Cài đặt → Gia sư AI**.
2. Nhập:
   - **Base URL**: ví dụ `https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, hoặc Ollama cục bộ `http://localhost:11434/v1`.
   - **Model**: tên model nhà cung cấp hỗ trợ (ví dụ `gpt-4o-mini`).
   - **API key**: dán khóa của bạn (có nút ẩn/hiện; với Ollama có thể để trống).
   - **Nhiệt độ trả lời (temperature)**: 0 = ổn định, bám tài liệu; khuyến nghị 0.2.
3. Nhấn **Kiểm tra kết nối** để thử gọi API, rồi **Lưu cài đặt**.
4. Mở **Gia sư AI**, chọn phạm vi tài liệu và bật **Tra cứu tài liệu (RAG)** để câu trả lời kèm trích dẫn trang.

Lưu ý bảo mật: mỗi người dùng có cấu hình AI và API key riêng, chỉ lưu trong cơ sở dữ liệu `data/study.db` trên máy chủ (mã hoá không áp dụng — hãy bảo vệ ổ đĩa/volume), **không được xuất kèm khi sao lưu** và chỉ gửi tới đúng Base URL đã cấu hình. Trên bản web, Base URL trỏ tới localhost/mạng nội bộ bị chặn để phòng SSRF (bật lại chỉ khi chạy cục bộ bằng `STUDIO_ALLOW_PRIVATE_AI=1`). AI có thể trả lời sai — hãy kiểm chứng qua liên kết nguồn được trích dẫn.

## Bảo mật & tài khoản

- Mật khẩu băm bằng **scrypt** (muối riêng từng tài khoản); phiên đăng nhập lưu trong SQLite, cookie `ss_session` có `HttpOnly`, `SameSite=Lax`, và `Secure` khi chạy HTTPS (`COOKIE_SECURE=auto`).
- Mọi request ghi (`POST`/`PATCH`/`DELETE`) yêu cầu header **`X-CSRF-Token`** khớp với phiên; frontend tự gắn header này.
- Giới hạn tần suất đăng nhập/đăng ký/đổi mật khẩu để chống dò mật khẩu; khoá tài khoản sẽ thu hồi mọi phiên; đổi/đặt lại mật khẩu thu hồi các phiên cũ.
- Tiêu đề bảo mật: CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, HSTS khi HTTPS.
- Phân quyền dữ liệu ở tầng truy vấn: mọi API tài liệu/trang/ghi chú/thẻ/ôn tập/quiz/kế hoạch/tìm kiếm/thống kê/chat/AI/xuất-nhập đều lọc theo `user_id` của phiên. Xuất/nhập bản sao lưu tự đổi mã ID để không đụng dữ liệu người khác.
- Biến môi trường: `STUDIO_ADMIN_EMAIL` / `STUDIO_ADMIN_PASSWORD` / `STUDIO_ADMIN_NAME` (tự tạo admin đầu tiên), `STUDIO_INVITE_ONLY=1` (mặc định), `STUDIO_ALLOW_LOCAL_PATHS`, `STUDIO_ALLOW_PRIVATE_AI`, `STUDIO_MAX_DOCS`, `STUDIO_USER_QUOTA_MB`, `STUDIO_DATA_DIR`, `COOKIE_SECURE`.

## Triển khai web (Fly.io)

Bản nhiều người dùng đã có sẵn `Dockerfile` (Node 24 + Python 3 + PyMuPDF + Tesseract OCR), `fly.toml` (region `sin`, 1 GB RAM, volume `study_data` → `/data`) và `scripts/backup.js`. Các bước tóm tắt — chi tiết trong [`DEPLOY.md`](DEPLOY.md):

```powershell
fly auth login
fly apps create <ten-app-duy-nhat>
fly volumes create study_data --region sin --size 3 --yes
fly secrets set STUDIO_ADMIN_EMAIL="ban@example.com" STUDIO_ADMIN_PASSWORD="MatKhauManh123!" STUDIO_ADMIN_NAME="Tên bạn"
fly deploy
```

- Ảnh Docker **không chứa** thư mục `data/` (không kèm PMBOK); dữ liệu nằm trên volume `/data` và được Fly snapshot hằng ngày.
- Chi phí tham khảo ~$7.2/tháng (máy 1 GB ~$6.70 + volume 3 GB ~$0.45), Free plan tặng $5 usage/tháng sau khi thêm thẻ → còn ~$2.2/tháng.

## Dữ liệu, sao lưu & khôi phục

- `data/study.db` (kèm `-wal`, `-shm`): SQLite chứa tài khoản, phiên, mã mời, tài liệu, mục lục, chỉ mục FTS5, ghi chú, thẻ, lịch sử ôn, quiz, kế hoạch, hội thoại, cài đặt (mỗi bảng dữ liệu học đều gắn `user_id`). Đổi thư mục dữ liệu bằng `STUDIO_DATA_DIR` (trên Fly là `/data`).
- `data/docs/<mã-tài-liệu>/`: cache trích xuất (`pages.jsonl`, `imgs/`, `meta.json`, `clean_pages.jsonl`); thư mục của tài liệu nào chỉ được phục vụ cho chủ sở hữu tài liệu đó.
- `data/uploads/`: tệp người dùng tải lên (được xoá khi xoá tài liệu hoặc xoá người dùng; tệp gốc nằm ngoài thư mục này khi "nhập từ đường dẫn" sẽ không bị xoá).

**Sao lưu:** Cài đặt → **Xuất bản sao lưu (.json)** — tải về toàn bộ dữ liệu học tập (ghi chú, thẻ, lịch sử ôn, tiến độ đọc, kế hoạch, quiz, hội thoại AI, cài đặt). API key không có trong tệp xuất.

**Khôi phục:** Cài đặt → **Nhập bản sao lưu…** — dữ liệu học tập của các tài liệu có trong bản sao lưu sẽ được thay thế bằng dữ liệu trong tệp; hãy chắc chắn thư viện đã có các tài liệu đó. Tệp hỏng hoặc không đúng định dạng sẽ báo lỗi rõ ràng và không thay đổi dữ liệu.

**Sao lưu phía máy chủ:** `node scripts/backup.js` tạo bản snapshot SQLite nhất quán trong `<DATA_DIR>/backups/` (trên Fly: `fly ssh console -C "node /app/scripts/backup.js"`). Fly cũng tự snapshot volume hằng ngày.

**Bắt đầu lại từ đầu:** dừng máy chủ, xoá `data/study.db` (cùng `-wal`, `-shm`) rồi chạy lại — cơ sở dữ liệu sẽ được tạo mới và trình duyệt hiện lại trang **Thiết lập**. (Tài liệu đã nạp như `pmbok8` sẽ cần thêm/nạp lại; riêng cache `data/docs/` có thể tận dụng lại.) Trên Fly, xoá volume là mất toàn bộ tài khoản và tài liệu — hãy sao lưu trước.

## Hệ thống thiết kế

Giao diện dùng hệ thống **“Drafting Desk”** — sổ tay kỹ thuật trên bàn vẽ: gáy sổ điều hướng màu mực xanh đen, nền giấy canh lạnh, một màu cobalt làm việc và cam tín hiệu cho việc cần chú ý; chữ Bahnschrift cho tiêu đề, Sitka/Constantia cho nội dung đọc, Cascadia Mono cho số trang. Toàn bộ dùng font hệ thống, không tải font ngoài.

- Token màu/chữ/bo góc/chuyển động, quy tắc từng thành phần, responsive và kiểm tra tương phản được ghi trong [`DESIGN.md`](DESIGN.md).
- Hỗ trợ sáng/tối qua token; tôn trọng `prefers-reduced-motion`; bố cục mobile 390px không tràn ngang trên mọi màn hình.
- Hệ thống được xây với skill thiết kế `ui-design` (UX Pilot) và các nguyên tắc từ `ui-skills` (`anthropics/frontend-design`, `emilkowalski/emil-design-eng`); thư mục `.agents/` và `skills-lock.json` chỉ dùng trong lúc phát triển, không cần để chạy ứng dụng.

## Kiến trúc thư mục

```
study-studio/
├─ setup.bat / setup.sh # Cài lần đầu: tạo .venv + cài pymupdf (Windows / Linux, macOS)
├─ start.bat / start.sh # Khởi động nhanh cục bộ (mở trình duyệt, bật cờ local-only)
├─ HUONG-DAN.md         # Hướng dẫn đầy đủ: cài đặt, sử dụng, quản trị, triển khai, sao lưu, FAQ
├─ server.js            # Máy chủ HTTP + định tuyến API (REST, SSE, upload streaming), auth/CSRF/quota
├─ ingest.py            # Bộ trích xuất Python: PDF (text + OCR Tesseract), DOCX, EPUB, TXT, MD
├─ Dockerfile           # Ảnh production: Node 24 + Python 3 + PyMuPDF + Tesseract (không kèm data/)
├─ fly.toml             # Cấu hình Fly.io (region sin, 1 GB RAM, volume study_data → /data)
├─ .dockerignore        # Loại data/, .venv/, .agents/, .git/ khỏi image
├─ DEPLOY.md            # Hướng dẫn triển khai Fly.io, secrets, sao lưu, xử lý sự cố
├─ scripts/
│  └─ backup.js         # Snapshot SQLite nhất quán vào <DATA_DIR>/backups/
├─ tools/
│  └─ md_pages.py       # Chuyển Markdown sạch → clean_pages.jsonl căn theo trang
├─ lib/
│  ├─ auth.js           # scrypt, phiên/cookie, CSRF, rate limit, mã mời, quản trị người dùng
│  ├─ db.js             # Kết nối SQLite, schema v2 (users/sessions/invites/…), adoptLegacyData
│  ├─ extract.js        # Tiện ích trích xuất/chuẩn hoá văn bản
│  ├─ jobs.js           # Hàng đợi xử lý nền (spawn ingest.py → buildDoc), resume khi khởi động lại
│  ├─ build-doc.js      # Dựng mục lục, khái niệm, khối văn bản, bảng, chỉ mục FTS5; overlay Markdown sạch
│  ├─ search.js         # Tìm kiếm toàn văn FTS5 (lọc theo user_id)
│  ├─ srs.js            # Thuật toán lặp lại ngắt quãng SM-2
│  ├─ study.js          # Nghiệp vụ học tập theo người dùng: thẻ, ôn, quiz, kế hoạch, thống kê, dashboard
│  └─ ai.js             # Gọi API tương thích OpenAI (chat streaming, RAG), chặn Base URL nội bộ
├─ web/
│  ├─ index.html        # Trang SPA duy nhất
│  ├─ css/app.css       # Toàn bộ giao diện (sáng/tối, responsive ≤900px & ≤720px)
│  └─ js/               # ES modules: app (router/shell), auth, admin, store, ui, api, icons + từng màn hình
├─ data/                # SQLite + cache tài liệu + tệp tải lên (không commit, không vào image)
└─ .venv/               # Python + pymupdf cho ingest.py (cục bộ, không commit)
```

Điểm kỹ thuật đáng chú ý:

- Máy chủ chỉ dùng module có sẵn của Node (`http`, `node:sqlite`, `fs`, `child_process`…), không có dependency npm.
- Tìm kiếm dùng SQLite **FTS5** (fallback LIKE nếu cần); thời gian lưu theo giờ địa phương dạng ISO và ngày dạng `YYYY-MM-DD`.
- Tải lên theo luồng (streaming) xuống `data/uploads/`, có thể huỷ giữa chừng; tác vụ nền tiếp tục nếu đóng hộp thoại và tự khôi phục sau khi khởi động lại máy chủ.
- Giao diện tự cuộn theo bố cục: thanh bên thành drawer dưới 900px; trình đọc chuyển sang bố cục dọc và ảnh trang nằm cùng luồng văn bản dưới 720px.

## Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `Cổng 5180 đang được sử dụng` | Đóng chương trình đang chiếm cổng, hoặc chạy `set PORT=5181 && node server.js` rồi mở `http://localhost:5181` |
| `start.bat` báo không tìm thấy Node.js | Cài Node.js 22+ từ https://nodejs.org/ (đảm bảo `node -v` chạy được trong cmd) rồi mở lại `start.bat` |
| Tài liệu PDF scan báo lỗi OCR | Kiểm tra Tesseract đã cài và có `eng.traineddata`; đặt `TESSDATA_PREFIX` trỏ tới thư mục `tessdata` nếu cài ở vị trí khác |
| Tài liệu mới không xử lý được | Kiểm tra `.venv\Scripts\python.exe` còn tồn tại và có `pymupdf`; xem log trong cửa sổ máy chủ |
| Gia sư AI báo kết nối thất bại | Kiểm tra Base URL (thường kết thúc bằng `/v1`), model, API key và mạng; dùng **Kiểm tra kết nối** trong Cài đặt để xem lỗi cụ thể. Trên bản web, `http://localhost…` bị chặn (trừ khi bật `STUDIO_ALLOW_PRIVATE_AI=1`) |
| Quên mật khẩu / không đăng nhập được | Nhờ quản trị vào **Quản trị → Người dùng → Đặt lại mật khẩu** (để trống để sinh mật khẩu tạm) rồi đăng nhập và đổi lại trong **Cài đặt → Tài khoản** |
| Mở web lần đầu hiện trang “Thiết lập không gian học của bạn” | Bình thường khi chưa có tài khoản nào (hoặc chưa đặt `STUDIO_ADMIN_EMAIL`/`STUDIO_ADMIN_PASSWORD`). Tạo quản trị đầu tiên tại đây |
| Người dùng mới không đăng ký được | Đăng ký là **invite-only**: quản trị tạo mã mời trong **Quản trị → Mã mời đăng ký** (kiểm tra mã còn hiệu lực và đúng email nếu đã gắn email) |
| Cần đổi tên miền / tăng RAM / tăng volume trên Fly | Xem [`DEPLOY.md`](DEPLOY.md) mục 9 và Fly Console → Certificates / Scaling |
