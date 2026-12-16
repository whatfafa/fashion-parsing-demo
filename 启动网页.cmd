@echo off
setlocal
cd /d "%~dp0"
set "STUDIO_PYTHON=python"
if exist ".venv\Scripts\python.exe" set "STUDIO_PYTHON=.venv\Scripts\python.exe"
if /i "%~1"=="--flip" (
    "%STUDIO_PYTHON%" gui.py --port 8653 --course-head training/linear_512/course_head.pt --flip --open
) else (
    "%STUDIO_PYTHON%" gui.py --port 8652 --course-head training/linear_512/course_head.pt --open
)
if errorlevel 1 pause
