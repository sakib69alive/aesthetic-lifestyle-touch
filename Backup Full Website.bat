@echo off
rem Aesthetic Lifestyle Touch - full website copy (code + design + data) in one zip, for moving to another PC or for safekeeping.
title ALT full backup
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\backup-full.ps1"
echo.
pause
