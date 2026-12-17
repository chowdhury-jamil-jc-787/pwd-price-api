@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" copy /Y ".env.example" ".env" >nul
if not exist ".venv\Scripts\python.exe" (
    where py >nul 2>&1
    if errorlevel 1 (
        python -m venv .venv
    ) else (
        py -3 -m venv .venv
    )
    if errorlevel 1 goto problem
)
".venv\Scripts\python.exe" -c "import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)"
if errorlevel 1 goto problem
if not exist ".venv\ratedesk-ready" (
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 goto problem
    echo installed>".venv\ratedesk-ready"
)
".venv\Scripts\python.exe" app.py
if errorlevel 1 goto problem
exit /b 0
:problem
echo Could not start RateDesk. Check Python 3.10+ and the message above.
pause
exit /b 1
