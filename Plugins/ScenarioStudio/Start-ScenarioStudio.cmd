@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Tools\Preview.ps1" %*
if errorlevel 1 pause
