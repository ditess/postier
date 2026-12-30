@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Postier a besoin de Node.js, gratuit. La page de telechargement va s ouvrir.
  echo Installe-le, puis relance Postier.
  start "" https://nodejs.org/fr/download
  pause
  exit /b 1
)
node ouvrir.js
if errorlevel 1 pause
