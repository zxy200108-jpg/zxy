@echo off
cd /d "%~dp0"
set "FISH_SETUP_PY=python"
py -3 -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>nul
if not errorlevel 1 set "FISH_SETUP_PY=py -3"
%FISH_SETUP_PY% -c "import sys;sys.exit(sys.version_info < (3,10))"
if errorlevel 1 goto failed
%FISH_SETUP_PY% -m venv .venv
if errorlevel 1 goto failed
.venv\Scripts\python.exe -m pip install --timeout 120 --retries 2 -r requirements.txt
if errorlevel 1 goto failed
echo {"action":"check"}| .venv\Scripts\python.exe integrations\douyin\worker.py
if errorlevel 1 goto failed
echo Dependencies verified. Restart the workbench, then connect.
pause
exit /b 0
:failed
echo Setup failed. Use Python 3.10+ or the self-contained EXE release.
pause
exit /b 1
