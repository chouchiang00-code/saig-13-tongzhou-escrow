@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
if errorlevel 1 exit /b 1
node --test --test-reporter=spec tests/cloud.test.mjs
set "status=%ERRORLEVEL%"
if not "%status%"=="0" echo 请确认已安装 Node.js 24，并检查上面的报错信息。
popd
if /i not "%~1"=="--no-pause" pause
exit /b %status%
