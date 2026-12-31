@echo off
:: DevOne - React web app launcher
title DevOne - Web
cd /d "%~dp0"

where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found. Install it from https://nodejs.org
    pause
    exit /b 1
)

if not exist "myvenv\Scripts\activate.bat" (
    echo [SETUP] Creating virtual environment...
    python -m venv myvenv
)
call myvenv\Scripts\activate.bat

echo [INFO] Installing Python dependencies...
pip install -r requirements.txt -q
if errorlevel 1 goto failed

echo [INFO] Building the frontend...
pushd frontend
call npm install --no-fund --no-audit
if errorlevel 1 goto failed
call npm run build
if errorlevel 1 goto failed
popd

echo.
echo DevOne is starting at http://127.0.0.1:8000  (CTRL+C to stop)
start "" /b cmd /c "timeout /t 6 /nobreak >nul & start http://127.0.0.1:8000"
python api.py
pause
exit /b 0

:failed
echo [ERROR] Setup failed. See the messages above.
pause
exit /b 1
