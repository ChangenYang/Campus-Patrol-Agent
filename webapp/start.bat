@echo off
chcp 65001 >nul
title 深圳河套学院智慧巡检指挥中心 — 本地预览
cd /d "%~dp0"

set PORT=8080

echo ================================================================
echo   深圳河套学院智慧巡检指挥中心 · 前端演示
echo   画布 1672x941 等比缩放（自适应任意分辨率）
echo ----------------------------------------------------------------
echo   本机访问:   http://127.0.0.1:%PORT%
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do (
  for /f "tokens=* delims= " %%b in ("%%a") do echo   局域网访问: http://%%b:%PORT%
)
echo ----------------------------------------------------------------
echo   关闭本窗口即停止服务
echo ================================================================

start "" http://127.0.0.1:%PORT%/

python -m http.server %PORT% --bind 0.0.0.0
if errorlevel 1 (
  echo.
  echo [!] 未找到 python，尝试使用 py 启动...
  py -m http.server %PORT% --bind 0.0.0.0
)
pause
