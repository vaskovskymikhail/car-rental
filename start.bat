@echo off
chcp 65001 >nul
title AutoProkat
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Download LTS: https://nodejs.org
  pause
  exit /b 1
)
node scripts\launch.js
pause
