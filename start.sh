#!/usr/bin/env bash
# Khởi động Study Studio cục bộ trên Linux / macOS (tương đương start.bat trên Windows).
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[Study Studio] Không tìm thấy Node.js. Cài Node.js 22+ tại https://nodejs.org/ rồi chạy lại ./start.sh" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[Study Studio] Cần Node.js 22 trở lên (hiện tại: $(node -v))." >&2
  exit 1
fi

# Cờ local-only giống start.bat: cho phép nhập đường dẫn trên ổ đĩa & AI local (Ollama).
export STUDIO_ALLOW_LOCAL_PATHS="${STUDIO_ALLOW_LOCAL_PATHS:-1}"
export STUDIO_ALLOW_PRIVATE_AI="${STUDIO_ALLOW_PRIVATE_AI:-1}"
export PORT="${PORT:-5180}"

if [ ! -x ".venv/bin/python" ] && ! command -v python3 >/dev/null 2>&1; then
  echo "[Study Studio] Lưu ý: chưa có .venv — chạy ./setup.sh một lần để cài PyMuPDF cho việc trích xuất tài liệu."
fi

URL="http://localhost:${PORT}"
echo "Study Studio: ${URL}  (nhấn Ctrl+C để dừng)"
if command -v xdg-open >/dev/null 2>&1; then
  (sleep 1; xdg-open "$URL" >/dev/null 2>&1 || true) &
elif command -v open >/dev/null 2>&1; then
  (sleep 1; open "$URL" >/dev/null 2>&1 || true) &
fi

exec node server.js
