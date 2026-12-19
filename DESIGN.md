# Study Studio — Hệ thống thiết kế “Drafting Desk”

Tài liệu này ghi lại định hướng thị giác, token và quy tắc thành phần đang được triển khai trong `web/css/app.css`. Mọi thay đổi giao diện sau này nên bám theo hệ thống này thay vì thêm màu/kích thước tuỳ ý.

## 1. Brief

- **Sản phẩm**: workspace học tập cá nhân, chạy offline, dành cho tài liệu chuyên môn nặng (PMBOK 8 – 401 trang): đọc sâu, đánh dấu, ghi chú, thẻ ghi nhớ SM-2, quiz, kế hoạch đọc theo ngày, thống kê, gia sư AI tuỳ chọn.
- **Người dùng**: người tự học ở nhà, ngồi máy tính nhiều giờ, đôi khi ôn thẻ trên điện thoại. Giao diện tiếng Việt, nội dung tài liệu giữ tiếng Anh.
- **Việc chính của giao diện**: giữ sự tập trung khi đọc và giúp người học thấy rõ tiến độ, việc cần làm hôm nay và những gì cần nhớ.
- **Tránh**: bảng màu kem ấm + serif + accent đất nung kiểu “AI mặc định”; thẻ bo tròn giống hệt nhau; pill cho mọi thứ; gradient trang trí; emoji trong tiêu đề; chữ in hoa giãn cách ở mọi nhãn.

## 2. Ý tưởng thị giác

Một **sổ tay kỹ thuật đặt trên bàn vẽ**:

- **Gáy sổ bằng mực xanh đen**: thanh điều hướng bên trái là một dải mực đậm (`--rail`), mục đang chọn có vạch chỉ mục màu cobalt. Đây là điểm nhấn mạnh nhất, phần còn lại giữ yên tĩnh.
- **Giấy canh bản vẽ**: nền xám pha lục lạnh (`--bg: #eceee9`), bề mặt trắng phấn (`--surface: #fbfbf8`), đường kẻ hairline, bán kính nhỏ 6–10px. Không dùng nền kem ấm.
- **Một màu làm việc duy nhất**: cobalt `#2248d0` cho hành động chính, liên kết, tiến độ, nét vẽ chỉ mục. Cam tín hiệu `#b8480e` chỉ dành cho chuỗi ngày học, thẻ đến hạn, ghi chú đánh dấu — như bút đỏ trên bản vẽ.
- **Tờ giấy đọc**: trong trình đọc, trang văn bản là một tờ giấy trắng có viền nằm trên nền chấm bi kỹ thuật; ảnh trang gốc là hình minh hoạ đóng khung bên cạnh.
- **Kiểu chữ làm nên cá tính**: tiêu đề UI dùng Bahnschrift (DIN 1451 trên Windows), nội dung đọc dùng Sitka Text / Constantia, số liệu & số trang dùng Cascadia Mono. Tất cả là font hệ thống — không tải font ngoài, giữ đúng yêu cầu offline.

## 3. Token (`web/css/app.css`)

### Màu — light (mặc định trong `:root`)

| Token | Giá trị | Vai trò |
|---|---|---|
| `--bg` | `#eceee9` | Nền giấy canh |
| `--surface` / `--surface-2` / `--surface-3` | `#fbfbf8` / `#f3f4ef` / `#e4e7e0` | Bề mặt chính / phụ / lấp đầy |
| `--border` / `--border-strong` | `#d7dbd2` / `#b2bab0` | Đường kẻ hairline / viền nhấn |
| `--text` / `--text-2` / `--muted` | `#131b22` / `#3b4752` / `#5e6a74` | Mực / chữ phụ / chú thích |
| `--accent` / `--accent-strong` / `--accent-soft` / `--accent-contrast` | `#2248d0` / `#1838a8` / `#e4eafb` / `#ffffff` | Cobalt làm việc |
| `--amber` / `--amber-soft` | `#b8480e` / `#fbeadf` | Cam tín hiệu |
| `--danger` / `--success` / `--info` / `--purple` | `#b42318` / `#17734a` / `#1a5fa8` / `#5b3db5` | Ngữ nghĩa trạng thái |
| `--rail` / `--rail-2` / `--rail-active-bg` / `--rail-mark` | `#111a21` / `#1a252e` / `#1e2c37` / `#7c9bff` | Gáy sổ điều hướng |
| `--canvas-dots` | chấm bi mực 8.5% | Nền bàn vẽ của trình đọc |
| `--resume-bg` / `--resume-bg-2` / `--resume-fg` / `--resume-muted` / `--resume-border` / `--resume-track` / `--resume-accent` | `#131b22` / `#1b2731` / `#f3f5f2` / `#a9b8c3` / trắng 14% / trắng 16% / `#8fa9ff` | Thẻ “Tiếp tục đọc” nền mực, chấm bi bản vẽ, ô số trang |
| `--rp-bg` / `--rp-fg` / `--rp-muted` / `--rp-soft` / `--rp-soft-hover` / `--rp-border` | `#1b3ec2` / `#ffffff` / `#c9d5ff` / trắng 15% / trắng 24% / trắng 20% | Panel “Cần ôn tập hôm nay” (cobalt) |
| `--rp-card-bg` / `--rp-card-fg` / `--rp-card-muted` | `#fbfbf8` / `#131b22` / `#5e6a74` | Flashcard nổi bên trong panel ôn tập |
| `--rp-primary-bg` / `--rp-primary-fg` | `#fbfbf8` / `#131b22` | Nút chính trên nền tối/cobalt (đảo màu ở dark theme) |

### Màu — dark (`html[data-theme="dark"]`)

Nền than xanh `#0d1318`, bề mặt `#141c23` / `#1a242d` / `#222e38`, chữ `#e8edf1`, cobalt sáng `#7c9bff` (chữ trên nút tối `#0a1230`), cam `#ff9c6e`. Gáy sổ tối hơn nền `#080d12`. `color-scheme` được khai báo ở `<meta name="color-scheme" content="light dark">` và trên `:root` / theme block để thanh cuộn và control gốc đổi theo.

Độ tương phản đã kiểm tra: chữ chính ≥ 14:1, chữ phụ ≥ 9:1, chú thích trên bề mặt ≥ 5.3:1 (light) / 5.6:1 (dark), nút chính ≥ 7:1, nhãn trên thanh mực ≥ 4.6:1.

### Chữ

| Token | Stack | Dùng cho |
|---|---|---|
| `--font-display` | `"Bahnschrift", "DIN Alternate", "Roboto Condensed", "Arial Narrow", "Segoe UI", sans-serif` | `h1–h4`, tên thương hiệu, tiêu đề thẻ, số liệu lớn, tiêu đề flashcard/quiz, mục lục cấp 1 |
| `--font-sans` | `"Segoe UI Variable Text", "Segoe UI", system-ui, …` | Nội dung UI, nút, biểu mẫu, nhãn |
| `--font-serif` | `"Sitka Text", "Constantia", "Iowan Old Style", Cambria, Georgia, serif` | Nội dung đọc: thân trang, câu hỏi quiz, flashcard, trích dẫn ghi chú, đoạn trích tìm kiếm |
| `--font-mono` | `"Cascadia Mono", "Cascadia Code", ui-monospace, Consolas, monospace` | Số trang, nhãn trang, số liệu nhỏ, phím tắt, token tìm kiếm |

Quy tắc: **chữ serif = nội dung cần đọc/ghi nhớ; chữ sans/display = giao diện; mono = dữ liệu tra cứu**. Không đặt chữ in hoa giãn cách cho nhãn; không accent một từ đơn lẻ trong tiêu đề.

### Hình khối & chuyển động

- Bán kính: `--radius: 10px`, `--radius-sm: 8px`, `--radius-xs: 6px`. Badge 5px, chip/nút 6–8px, tờ giấy đọc 4px.
- Bóng: `--shadow-sm` gần như phẳng; `--shadow-md` cho thẻ nổi/flashcard; `--shadow-lg` cho modal/toast/drawer.
- Chuyển động: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out`, `--ease-drawer`; thời lượng 120–240ms; phản hồi nhấn `scale(0.97)` cho nút/chip, `scale(0.94)` cho icon; chỉ animate `transform`, `opacity`, màu, border.
- `prefers-reduced-motion: reduce` tắt mọi chuyển động vị trí và cuộn mượt.

## 4. Quy tắc thành phần

- **Gáy sổ**: brand mark là ô sáng 36px bo 6px; mục điều hướng bo 6px, hover `--rail-2`, active nền `--rail-active-bg` + vạch trái 2px `--rail-mark`.
- **Đầu trang**: `.page-head` có đường kẻ dưới; `h1` 29px Bahnschrift; `.section-head` cũng có đường kẻ dưới thay vì tiêu đề nổi.
- **Tổng quan — “Briefing desk”** (kết hợp UX Pilot **Direction 1 + 3**):
  - Lưới 12 cột: thẻ **Tiếp tục đọc** nền mực (8 cột) + thẻ **Tuần này** có vòng tròn mục tiêu thời gian (4 cột); 4 ô số liệu (3 cột mỗi ô); **Thời gian học** 7 ngày (5 cột) + **Nhiệm vụ hôm nay** (7 cột); **Cần ôn tập hôm nay** (4) + **Mục tiêu tuần** (4) + **Ghi chú gần đây** (4).
  - Thẻ “Tiếp tục đọc” dùng nền mực `--resume-bg`, chấm bi bản vẽ, vệt sáng cobalt, tiêu đề Bahnschrift 29px, thanh tiến độ cobalt nhạt, nút chính nền giấy, và **ô số trang** lớn (Bahnschrift 64px, mono label) bên phải — không dùng blob gradient hay emoji. Khi chưa có tài liệu, thẻ trở thành lời mời tải lên/nhập đường dẫn.
  - 4 ô số liệu: nhãn nhỏ trên, số Bahnschrift 27px, dòng phụ ngữ nghĩa (xanh cho % tài liệu, cam cho chuỗi ngày).
  - Biểu đồ 7 ngày: cột cao theo thời gian học, ngày hôm nay màu cobalt đặc, ngày không hoạt động là cột viền nét đứt; chân thẻ có trung bình/ngày và hôm nay.
  - Nhiệm vụ hôm nay: danh sách checklist trong một thẻ, vòng tròn trạng thái (xanh khi xong, vòng cobalt cho việc kế tiếp), hàng kế tiếp được viền + nền cobalt nhạt.
  - Panel ôn tập: nền cobalt `--rp-bg`, badge số thẻ, flashcard nền giấy bên trong, 4 nút tự đánh giá **Lại / Khó / Tốt / Dễ** (nút Dễ nổi bật) gọi trực tiếp `/api/review/answer` rồi tải lại tổng quan; trạng thái rỗng có thông điệp hướng dẫn + nút tạo thẻ.
  - Mục tiêu tuần: 3 thanh tiến độ (thời gian học — cobalt, lượt ôn thẻ — cam, ngày học — xanh) với giá trị mono; chân thẻ dẫn sang Kế hoạch.
  - Ghi chú gần đây: tối đa 3 mục (icon theo loại, tiêu đề 1 dòng, meta loại · trang · tài liệu), nút “+” mở Ghi chú; trạng thái rỗng dẫn về Thư viện.
- **Nút**: chính = cobalt đặc; phụ = viền; hover đổi viền sang cobalt; nhấn co nhẹ. Nút nguy hiểm dùng đỏ dịu.
- **Badge / chip**: nhãn chữ nhật nhỏ bo 5px; chip lọc bo 7px với trạng thái active nền cobalt. Không dùng pill 999px cho chip lọc.
- **Trình đọc**: thanh công cụ trắng gọn; tờ giấy đọc 800px (chia đôi 920px) trên nền chấm bi; tiêu đề cấp 1 có gạch chân hairline; badge trang dạng mono; thanh bôi đen nổi bo 8px với ô màu vuông bo 4px.
- **Flashcard**: tờ thẻ có viền trên 4px cobalt, câu hỏi serif 24px, hàng nút tự đánh giá 4 cột có viền màu ngữ nghĩa.
- **Quiz**: thẻ có viền trên cobalt, câu hỏi serif, đáp án bo 8px với phím số trong ô Bahnschrift.
- **Gia sư AI**: bong bóng người dùng cobalt, trợ lý nền trắng viền mảnh; nguồn trích dẫn dạng chip bo 5px; drawer mobile có nút đóng riêng và chạm ngoài để đóng.
- **Tìm kiếm**: ô tìm lớn bo 8px; mỗi kết quả có vạch trái 3px chuyển cobalt khi hover; đoạn trích serif với `mark` vàng.
- **Biểu mẫu**: input bo 7px, focus ring 3px cobalt nhạt; segmented control dạng ô bo 8px, active viền cobalt + nền `--accent-soft`.
- **Modal / toast**: modal bo 12px, đầu có đường kẻ; toast bo 8px với vạch trái màu theo loại.

## 5. Bố cục & responsive

- Desktop: rail 236px cố định; nội dung tối đa 1280px; lưới 12 cột cho Tổng quan (`.dash-grid`), hai cột `.grid-side` tỉ lệ `1.4fr / 1fr` cho các trang khác.
- ≤ 1180px: Tổng quan gom thẻ lớn về 12 cột (mỗi thẻ một hàng), 4 ô số liệu còn 2×2.
- ≤ 1080px: lưới 4 cột co còn 2; settings một cột.
- ≤ 900px: rail thành drawer trượt (`translateX(-105%)`, scrim tối); menu hamburger xuất hiện; grid-side một cột `minmax(0, 1fr)`; sidebar Gia sư AI thành drawer với nút đóng.
- ≤ 720px: mọi lưới một cột `minmax(0, 1fr)`; Tổng quan: ô số trang ẩn, đầu trang có streak full-width + 2 nút chia đôi, ô số liệu giữ 2 cột; tờ giấy đọc tràn viền không viền/bóng; ảnh trang trong chế độ Chia đôi nằm cùng luồng văn bản; rating 2 cột; modal thành bottom sheet.
- Mọi item lưới có `min-width: 0` để nội dung dài không đẩy tràn ngang. Đã kiểm tra không tràn ngang ở 390px trên toàn bộ 12 màn hình với dữ liệu mẫu.

## 6. Khả năng tiếp cận

- `:focus-visible` viền 2px `--focus` (cobalt) lệch 2px, không đổi hình dạng control.
- Vùng bấm chính ≥ 36–40px; nút nhỏ ≥ 30px; input cao 40px.
- Trạng thái không chỉ dựa vào màu: badge có chữ, đáp án quiz có dấu đúng/sai + màu, vạch trạng thái nhiệm vụ đi kèm badge “Hoàn thành”.
- Tôn trọng `prefers-reduced-motion`; `color-scheme` đúng theo theme; `lang="vi"`; ảnh trang có alt; dialog có `role="dialog"`, `aria-modal`, đóng bằng Esc.

## 7. Nguồn cảm hứng & công cụ đã dùng

- `npx ui-skills` → `anthropics/frontend-design` (định hướng thị giác khác biệt, tránh mặc định AI), `emilkowalski/emil-design-eng` (craft tương tác, easing, phản hồi nhấn, reduced motion).
- `npx skills add uxpilot-ai/frontend-design-skill` → skill `ui-design` đã cài tại `.agents/skills/ui-design/` (quy trình brief → thiết kế → dựng trong stack → đối chiếu ảnh chụp). MCP UX Pilot đã kết nối sau đó; Tổng quan lấy cảm hứng từ cặp **Direction 1 + 3** trong trang UX Pilot `Untitled File` (https://uxpilot.ai/a/ui-design?page=ZPNEPxbGuHxYrvcXQts5), dựng lại trực tiếp từ ảnh preview bằng token của hệ Drafting Desk (gói free không xuất HTML gốc).
- `modern-web-guidance` (CSS architecture, dark mode, dialog, motion) cho token, `color-scheme`, `prefers-reduced-motion` và cấu trúc CSS.

## 8. Tệp liên quan

- `web/css/app.css` — toàn bộ token + thành phần + responsive.
- `web/index.html` — favicon, `theme-color`, script chống nháy theme.
- `web/js/app.js` — placeholder tìm kiếm theo bề rộng, chữ ký thương hiệu.
- `web/js/dashboard.js` — lời chào không emoji.
- `DESIGN.md` — tài liệu này.

## 9. Màn hình xác thực & quản trị (bổ sung cho bản nhiều người dùng)

- **Đăng nhập / Thiết lập / Đăng ký bằng mã mời** dùng bố cục chia đôi `.auth-screen`: panel thương hiệu bên trái (nền mực xanh đen `--resume-bg`, lưới chấm mờ, tiêu đề Bahnschrift, 3 gạch đầu dòng quyền lợi) và thẻ biểu mẫu bên phải (nền giấy canh `--canvas-dots`, viền trên 3px cobalt, nút hiện/ẩn mật khẩu, liên kết chuyển chế độ). Dưới 900px gộp một cột, ẩn danh sách quyền lợi.
- **Khối tài khoản ở gáy sổ** `.side-account`: avatar tròn chữ cái đầu, tên + email rút gọn bằng ellipsis, nút đăng xuất. Hiển thị cả trong drawer mobile.
- **Trang Quản trị**: 4 ô số liệu (người dùng, mã mời hiệu lực, tài liệu, dung lượng), bảng **Người dùng** đặt trước (trạng thái, thao tác khoá/mở, đặt lại mật khẩu, xoá; bản thân chỉ được đổi mật khẩu trong Cài đặt), tiếp theo là thẻ **Mã mời đăng ký** (biểu mẫu email/ghi chú/hạn dùng, banner mã mới kèm nút sao chép, bảng mã có trạng thái Hiệu lực/Đã dùng/Hết hạn). Bảng cuộn ngang trong `.table-wrap` trên màn nhỏ.
- **Cài đặt → Tài khoản**: thẻ đầu tiên trong cột phải, hiển thị avatar + tên + email + badge vai trò, biểu mẫu đổi mật khẩu 3 ô, phản hồi bằng `.test-result`.
- Màu và trạng thái dùng lại token hiện có: cobalt `--accent` cho hành động chính, `--danger` cho khoá/xoá, badge `badge-accent|success|danger|muted`; không thêm font hay màu ngoài hệ thống.
