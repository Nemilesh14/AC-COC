@echo off
rem Double-click to start AC War Room in your browser (no AC Council Studio needed).
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 22.13 or newer ^(24 recommended^) from https://nodejs.org and run this again.
  start https://nodejs.org
  pause
  exit /b 1
)
node server\index.js %*
pause
