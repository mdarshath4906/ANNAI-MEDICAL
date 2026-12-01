@echo off
setlocal
title ANNAI MEDICAL - Launcher

set "ROOT_DIR=%~dp0"

echo ==================================================
echo   ANNAI MEDICAL - Smart Pharmacy Management System
echo ==================================================
echo.

netstat -ano | findstr /R ":8000 .*LISTENING" >nul 2>&1
if %errorlevel%==0 (
    echo [OK] Backend already listening on port 8000. Skipping duplicate launch.
) else (
    echo [START] Launching Backend API window...
    start "ANNAI MEDICAL - Backend" cmd /k ""%ROOT_DIR%start_backend.bat""
)

netstat -ano | findstr /R ":5173 .*LISTENING" >nul 2>&1
if %errorlevel%==0 (
    echo [OK] Frontend already listening on port 5173. Skipping duplicate launch.
) else (
    echo [START] Launching Frontend UI window...
    start "ANNAI MEDICAL - Frontend" cmd /k ""%ROOT_DIR%start_frontend.bat""
)

echo.
echo Waiting for services to initialize...
timeout /t 4 /nobreak >nul

echo.
echo Application URL : http://127.0.0.1:5173
echo API Health URL  : http://127.0.0.1:8000/api/v1/health
echo.
start "" "http://127.0.0.1:5173"
echo Both services launched. Close the respective terminal windows to stop them.
pause
