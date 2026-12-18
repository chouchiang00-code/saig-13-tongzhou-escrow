@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
if errorlevel 1 exit /b 1
echo 此窗口仅在本机启动 SQLite 预演。使用云端请打开「打开同舟云端版.cmd」。
echo 请复制下方网址至浏览器。按 Ctrl+C 停止本机预演。
node dev.mjs
set "status=%ERRORLEVEL%"
popd
if not "%status%"=="0" pause
exit /b %status%
