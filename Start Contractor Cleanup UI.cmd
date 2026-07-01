@echo off
setlocal

pushd "%~dp0" >nul

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-ui.ps1" %*
set "EXITCODE=%ERRORLEVEL%"

popd >nul

if not "%EXITCODE%"=="0" (
  echo.
  echo Contractor Cleanup UI did not start. Leave this window open and share the messages above.
  pause
  exit /b %EXITCODE%
)

exit /b 0
