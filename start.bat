@echo off
chcp 65001 >nul
setlocal
title Study Studio
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  [Study Studio] Không tìm thấy Node.js trên máy.
  echo  Hãy cài Node.js phiên bản 22 trở lên từ https://nodejs.org/ rồi chạy lại start.bat.
  echo.
  pause
  exit /b 1
)

echo.
echo  Đang khởi động Study Studio...
echo  Địa chỉ: http://localhost:5180
echo  Nhấn Ctrl+C trong cửa sổ này để dừng máy chủ.
echo.

rem Mở trình duyệt sau 2 giây, trong lúc máy chủ khởi động
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:5180'"

rem Local desktop features: import from server paths + local AI endpoints
set "STUDIO_ALLOW_LOCAL_PATHS=1"
set "STUDIO_ALLOW_PRIVATE_AI=1"

node server.js

echo.
echo  Máy chủ đã dừng.
pause
endlocal
