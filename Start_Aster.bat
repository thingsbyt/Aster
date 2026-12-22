@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0" || goto failed
set "ASTER_BIN=node_modules\electron\dist\electron.exe"
set "ASTER_MODE="
if /i "%~1"=="--practice" set "ASTER_MODE=--practice"
where /q node.exe
if errorlevel 1 (
  if exist "%ASTER_BIN%" goto launch
  echo Install Node.js 24 with npm from https://nodejs.org/ and reopen this launcher.
  goto failed
)
node.exe scripts\first-run.cjs
if errorlevel 1 goto failed
:launch
"%ASTER_BIN%" . %ASTER_MODE%
set "ASTER_EXIT=%ERRORLEVEL%"
if "%ASTER_EXIT%"=="0" exit /b 0
echo Aster exited with code %ASTER_EXIT%.
pause
exit /b %ASTER_EXIT%
:failed
echo See README.md for setup and checks.
pause
exit /b 1
