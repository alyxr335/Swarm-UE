@echo off
setlocal
where node.exe >nul 2>&1
if errorlevel 1 (
  start "" "%~dp0Web\study.html"
  exit /b
)
node "%~dp0tools\study-server.cjs" --open
if errorlevel 1 pause
