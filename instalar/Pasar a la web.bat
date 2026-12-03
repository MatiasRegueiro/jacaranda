@echo off
cd /d "%~dp0"
title Pasar Jacaranda a la web
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0pasar_a_la_web.ps1"
echo.
pause
