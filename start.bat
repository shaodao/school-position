@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   班级座位表 - 用本机服务打开（适用于双击 index.html 后没有文件夹权限的情况）
echo.
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\serve.ps1" -Port 8787
timeout /t 2 /nobreak >nul
start "" "http://localhost:8787/index.html"
echo   已经在浏览器里打开了。若没反应，手动访问： http://localhost:8787/index.html
echo   停止服务：关掉那个最小化的 PowerShell 窗口即可（数据不受影响）。
echo.
timeout /t 5 /nobreak >nul
