@echo off
setlocal EnableExtensions DisableDelayedExpansion
if not exist "%~dp0docs\index.html" (
  echo Missing docs\index.html. Extract the complete package before opening this guide.
  pause
  exit /b 1
)
start "" "%~dp0docs\index.html"
exit /b 0
