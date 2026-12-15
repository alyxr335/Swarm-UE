@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "DEMO_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if exist "%SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe" set "DEMO_PS=%SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
"%DEMO_PS%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Check-Environment.ps1" %*
set "DEMO_EXIT=%ERRORLEVEL%"
echo.
pause
exit /b %DEMO_EXIT%
