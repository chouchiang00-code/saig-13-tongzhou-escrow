@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
where node.exe >nul 2>&1 || goto missing
node.exe -e "require('node:sqlite')" >nul 2>&1 || goto missing
node.exe build.cjs --check || goto failed
node.exe --test --test-reporter=spec tests/engine.test.cjs tests/service.test.cjs tests/database.test.cjs || goto failed
echo All local tests passed.
set "RESULT=0"
goto done
:missing
echo Node.js with node:sqlite is needed to run these tests. Use Node.js 24.
:failed
set "RESULT=1"
:done
if /i not "%~1"=="--no-pause" pause
popd
exit /b %RESULT%
