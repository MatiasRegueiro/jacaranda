@echo off
cd /d "%~dp0"
title Instalar el buscador de Jacaranda
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1"
echo.
pause
