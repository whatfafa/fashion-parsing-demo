@echo off
setlocal
cd /d "%~dp0"
set "STUDIO_PYTHON=python"
if exist ".venv\Scripts\python.exe" set "STUDIO_PYTHON=.venv\Scripts\python.exe"
"%STUDIO_PYTHON%" gui.py --port 8651 --course-head training/course_head.pt --open
if errorlevel 1 pause
