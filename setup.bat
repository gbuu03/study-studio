@echo off
chcp 65001 >nul
setlocal
title Study Studio - Cài đặt lần đầu
cd /d "%~dp0"

echo.
echo  ============================================
echo   Study Studio - Cài đặt lần đầu (Windows)
echo  ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo  [Lỗi] Không tìm thấy Node.js.
  echo  Hãy cài Node.js phiên bản 22 trở lên tại https://nodejs.org/ rồi chạy lại setup.bat.
  echo.
  pause
  exit /b 1
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set "NODE_MAJOR=%%v"
if %NODE_MAJOR% LSS 22 (
  echo  [Lỗi] Cần Node.js 22 trở lên, máy đang có phiên bản %NODE_MAJOR%.
  echo  Tải bản mới tại https://nodejs.org/ rồi chạy lại setup.bat.
  echo.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node -v') do echo  - Node.js %%v : OK

if exist ".venv\Scripts\python.exe" (
  echo  - Môi trường .venv đã tồn tại - dùng lại.
  goto :install_pkg
)

set "PY="
py -3 --version >nul 2>nul && set "PY=py -3"
if not defined PY (
  python --version >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo.
  echo  [Lưu ý] Không tìm thấy Python 3.11+.
  echo  - Nếu bạn chỉ đọc và ôn tập với tài liệu đã xử lý: bỏ qua, chạy start.bat là được.
  echo  - Nếu bạn muốn tải tài liệu mới lên ^(PDF/DOCX/EPUB/TXT/MD^): hãy cài Python 3.11+
  echo    tại https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^) rồi chạy lại setup.bat.
  echo.
  pause
  exit /b 0
)

echo.
echo  [1/2] Tạo môi trường Python .venv ...
%PY% -m venv .venv
if errorlevel 1 (
  echo  [Lỗi] Không tạo được .venv. Kiểm tra bản cài Python có đầy đủ venv/ensurepip.
  echo.
  pause
  exit /b 1
)

:install_pkg
".venv\Scripts\python.exe" -c "import pymupdf" >nul 2>nul
if not errorlevel 1 goto :pymupdf_ok
echo  [2/2] Cài pymupdf==2.3 (cần Internet lần đầu, khoảng 70 MB) ...
".venv\Scripts\python.exe" -m pip --version >nul 2>nul || ".venv\Scripts\python.exe" -m ensurepip --upgrade >nul 2>nul
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check --no-input --quiet pymupdf==2.3
if errorlevel 1 (
  echo  [Lỗi] Cài pymupdf thất bại. Kiểm tra kết nối mạng rồi chạy lại setup.bat.
  echo  Nếu vẫn lỗi, hãy xoá thư mục .venv rồi chạy lại setup.bat.
  echo.
  pause
  exit /b 1
)
:pymupdf_ok
".venv\Scripts\python.exe" -c "import pymupdf; print('  - PyMuPDF', pymupdf.__version__, ': OK')"

where tesseract >nul 2>nul
if errorlevel 1 (
  if not exist "C:\Program Files\Tesseract-OCR\tesseract.exe" (
    echo.
    echo  [Lưu ý] Chưa tìm thấy Tesseract OCR.
    echo  - PDF có lớp văn bản / DOCX / EPUB / TXT / MD vẫn xử lý bình thường.
    echo  - Chỉ PDF scan ^(ảnh chụp^) mới cần Tesseract: https://github.com/UB-Mannheim/tesseract/wiki
    echo    ^(nhớ cài kèm gói ngôn ngữ "English"^).
  ) else (
    echo  - Tesseract OCR: OK
  )
) else (
  echo  - Tesseract OCR: OK
)

echo.
echo  Hoàn tất! Chạy start.bat để mở Study Studio tại http://localhost:5180
echo.
pause
endlocal
