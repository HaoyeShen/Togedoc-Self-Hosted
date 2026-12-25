@echo off
setlocal
cd /d "%~dp0"
"%~dp0python\python.exe" -I -B "%~dp0launcher.py" %*
if errorlevel 1 (
  if "%~1"=="" pause
  exit /b 1
)
