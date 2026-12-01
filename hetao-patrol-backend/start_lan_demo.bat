@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo =================================================================
echo   深圳河套学院（SLAI）智慧巡检指挥中心 · 一体化局域网演示服务
echo =================================================================
set "LAN_IP="
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /i "IPv4" ^| findstr /v "198.18." ^| findstr /v "10.1.217." ^| findstr /v "169.254."') do (
  set "LAN_IP=%%a"
  goto :found_ip
)
:found_ip
if not defined LAN_IP set "LAN_IP=127.0.0.1"
set "LAN_IP=%LAN_IP: =%"
echo [大屏指挥中心]  http://%LAN_IP%:8000/
echo [保安手机端  ]  http://%LAN_IP%:8000/guard
echo [后端联调台  ]  http://%LAN_IP%:8000/debug
echo [OpenAPI文档 ]  http://%LAN_IP%:8000/docs
echo =================================================================
.\.venv\Scripts\uvicorn.exe app.server:app --host 0.0.0.0 --port 8000
pause
