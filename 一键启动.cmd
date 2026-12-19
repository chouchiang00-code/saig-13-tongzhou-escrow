@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
call ".\05_云端账户版\本机预演.cmd"
set "result=%ERRORLEVEL%"
popd
exit /b %result%
