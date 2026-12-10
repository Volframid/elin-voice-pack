@echo off
setlocal
powershell -NoProfile -File "%~dp0lib\maintenance.ps1" %*
if "%~1"=="" pause
endlocal
