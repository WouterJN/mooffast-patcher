@echo off
where node >nul 2>nul
if errorlevel 1 (
  echo Mooffast Patch needs Node.js 22.18 or newer: https://nodejs.org
  pause
  exit /b 1
)
node --no-warnings "%~dp0scripts\start.mjs" %*
if errorlevel 1 pause
