@echo off
rem Double-click to run install-host.ps1 (Windows does not start a .ps1 that way).
if not exist "%~dp0install-host.ps1" (
  echo install-host.ps1 is not next to this file. Extract the whole zip first, then try again.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-host.ps1" %*
set RESULT=%ERRORLEVEL%
echo.
if not "%RESULT%"=="0" echo FAILED. See the message above.
pause
exit /b %RESULT%
