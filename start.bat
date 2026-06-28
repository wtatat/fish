@echo off
title Fish.io server
cd /d "%~dp0server"
echo ============================================
echo   Fish.io - starting local server...
echo ============================================
if not exist node_modules (
  echo Installing dependencies (first run only)...
  call npm install
)
echo Opening game in your browser: http://localhost:3000
start "" http://localhost:3000
echo.
echo Server running. Keep this window open while playing.
echo Press Ctrl+C to stop.
node server.js
pause
