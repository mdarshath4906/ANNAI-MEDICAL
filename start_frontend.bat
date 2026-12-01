@echo off
setlocal
title ANNAI MEDICAL - Frontend UI (Port 5173)

set "ROOT_DIR=%~dp0"
set "FRONTEND_DIR=%ROOT_DIR%frontend"

if not exist "%FRONTEND_DIR%\package.json" (
    echo [ERROR] Frontend directory not found at "%FRONTEND_DIR%"
    pause
    exit /b 1
)

if not exist "%FRONTEND_DIR%\node_modules" (
    echo [ERROR] Frontend dependencies are missing ^(node_modules not found^).
    echo Run "cd frontend && npm.cmd install" first.
    pause
    exit /b 1
)

netstat -ano | findstr /R ":5173 .*LISTENING" >nul 2>&1
if %errorlevel%==0 (
    echo [INFO] Port 5173 is already occupied. Frontend server may already be running:
    netstat -ano | findstr /R ":5173 .*LISTENING"
    echo Skipping duplicate frontend startup.
    pause
    exit /b 0
)

cd /d "%FRONTEND_DIR%"
echo Starting ANNAI MEDICAL Frontend UI on http://127.0.0.1:5173 ...
call npm.cmd run dev -- --host 127.0.0.1 --port 5173

if errorlevel 1 (
    echo.
    echo [ERROR] Frontend server exited with an error. Check the logs above.
)
pause
