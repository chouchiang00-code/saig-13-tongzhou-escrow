@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
if /i "%~1"=="--file" goto file
where node.exe >nul 2>&1 || goto missing
node.exe -e "require('node:sqlite'); if(!crypto.randomUUID||parseInt(process.versions.node)<24)process.exit(1)" >nul 2>&1 || goto missing
node.exe server.cjs --open %*
if errorlevel 1 (
  echo 数据库服务未启动，请检查上方提示。不会自动切换至离线账本。
  if /i not "%~1"=="--no-pause" pause
  popd
  exit /b 1
)
goto done
:missing
echo 数据库版需要 Node.js 24 或更高版本，且须支持 node:sqlite。
echo 如需单独离线演示，可直接打开 index.html。两种模式的数据分开保存。
if /i not "%~1"=="--no-pause" pause
popd
exit /b 1
:file
start "" "%~dp0index.html"
:done
popd
endlocal
