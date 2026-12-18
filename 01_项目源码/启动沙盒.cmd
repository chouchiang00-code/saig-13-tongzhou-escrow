@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
if /i "%~1"=="--file" goto file
where node.exe >nul 2>&1 || goto file
node.exe -e "require('node:sqlite'); if(!crypto.randomUUID)process.exit(1)" >nul 2>&1 || goto file
node.exe server.cjs --open %*
if errorlevel 1 (
  echo Unable to start local service. Run index.html for a separate offline book.
  pause
)
goto done
:file
start "" "%~dp0index.html"
:done
popd
endlocal
