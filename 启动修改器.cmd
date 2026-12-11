@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 需要 Node.js 22 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)
node server.mjs --open
if errorlevel 1 pause
