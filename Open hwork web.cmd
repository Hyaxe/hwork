@echo off
cd /d "%~dp0"
if not exist "node_modules" (
 echo Install dependencies with npm ci first.
 pause
 exit /b 1
)
node scripts\app.mjs %*
if errorlevel 1 pause
