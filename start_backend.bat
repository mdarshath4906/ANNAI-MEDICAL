@echo off
setlocal
title ANNAI MEDICAL - Backend API (Port 8000)

set "ROOT_DIR=%~dp0"
set "BACKEND_DIR=%ROOT_DIR%backend"
set "VENV_PY=%BACKEND_DIR%\.venv\Scripts\python.exe"

if not exist "%VENV_PY%" (
    echo [ERROR] Python virtual environment not found at:
    echo   "%VENV_PY%"
    echo Please create the virtual environment and install backend\requirements.txt first.
    pause
    exit /b 1
)

if not exist "%BACKEND_DIR%\.env" (
    echo [ERROR] Backend configuration file missing: "%BACKEND_DIR%\.env"
    echo Copy backend\.env.example to backend\.env and configure it before starting.
    pause
    exit /b 1
)

netstat -ano | findstr /R ":8000 .*LISTENING" >nul 2>&1
if %errorlevel%==0 (
    echo [INFO] Port 8000 is already occupied. Backend server may already be running:
    netstat -ano | findstr /R ":8000 .*LISTENING"
    echo Skipping duplicate backend startup.
    pause
    exit /b 0
)

cd /d "%BACKEND_DIR%"
echo Starting ANNAI MEDICAL Backend API on http://127.0.0.1:8000 ...
"%VENV_PY%" -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

if errorlevel 1 (
    echo.
    echo [ERROR] Backend server exited with an error. Check the logs above.
)
pause
