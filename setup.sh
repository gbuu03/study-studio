#!/usr/bin/env bash
# Cài đặt lần đầu trên Linux / macOS: tạo .venv và cài PyMuPDF cho bộ trích xuất ingest.py.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[Study Studio] Cảnh báo: chưa tìm thấy Node.js 22+ — cần Node.js để chạy máy chủ (https://nodejs.org/)." >&2
fi

if [ -x ".venv/bin/python" ]; then
  echo "[1/2] .venv đã tồn tại — dùng lại."
else
  PY="${PYTHON:-python3}"
  if ! command -v "$PY" >/dev/null 2>&1; then
    echo "[Study Studio] Không tìm thấy $PY. Hãy cài Python 3.11+ (Ubuntu/Debian: sudo apt install python3 python3-venv) rồi chạy lại ./setup.sh" >&2
    exit 1
  fi
  echo "[1/2] Tạo môi trường Python .venv ..."
  "$PY" -m venv .venv
fi

if .venv/bin/python -c "import pymupdf" >/dev/null 2>&1; then
  echo "[2/2] PyMuPDF đã có trong .venv — bỏ qua cài đặt."
else
  echo "[2/2] Cài pymupdf==2.3 ..."
  if ! .venv/bin/python -m pip --version >/dev/null 2>&1; then
    .venv/bin/python -m ensurepip --upgrade >/dev/null 2>&1 || true
  fi
  if ! .venv/bin/python -m pip install --disable-pip-version-check --quiet pymupdf==2.3; then
    echo "[Lỗi] Không cài được pymupdf. Kiểm tra mạng, hoặc xoá thư mục .venv rồi chạy lại ./setup.sh." >&2
    exit 1
  fi
fi
.venv/bin/python -c "import pymupdf; print('  - PyMuPDF', pymupdf.__version__, ': OK')"

if ! command -v tesseract >/dev/null 2>&1; then
  echo
  echo "[Lưu ý] Chưa có Tesseract OCR — PDF có lớp văn bản vẫn xử lý bình thường;"
  echo "        PDF scan cần cài thêm: Ubuntu/Debian 'sudo apt install tesseract-ocr tesseract-ocr-eng', macOS 'brew install tesseract'."
fi

echo
echo "Hoàn tất! Chạy ./start.sh để mở Study Studio tại http://localhost:5180"
