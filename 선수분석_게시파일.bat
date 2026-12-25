@echo off
chcp 65001 >nul
set PYTHONUTF8=1
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (py -3 db\tools\publish_analysis.py) else (python db\tools\publish_analysis.py)
if errorlevel 1 pause
pause
