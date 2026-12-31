@echo off
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
 echo Install dependencies with npm ci first.
 pause
 exit /b 1
)
if not exist "build\index.html" (
 call npm run desktop
) else (
 call npm start
)
if errorlevel 1 pause
