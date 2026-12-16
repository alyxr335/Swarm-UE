@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Keep Windows PowerShell from importing incompatible PowerShell 7 modules.
set "PSModulePath=%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules;%ProgramFiles%\WindowsPowerShell\Modules"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\Start-Station.ps1" %*
if errorlevel 1 pause
