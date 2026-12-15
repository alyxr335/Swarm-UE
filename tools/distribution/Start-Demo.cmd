@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "DEMO_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if exist "%SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe" set "DEMO_PS=%SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
"%DEMO_PS%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-Demo.ps1" %*
set "DEMO_EXIT=%ERRORLEVEL%"
if not "%DEMO_EXIT%"=="0" (
  echo.
  echo Launch did not complete. Read the message above and the logs folder.
  pause
)
exit /b %DEMO_EXIT%
