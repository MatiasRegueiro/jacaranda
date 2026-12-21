@echo off
cd /d "%~dp0"
title Agregar un segundo runner de Jacaranda
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1" -Segundo
echo.
pause
