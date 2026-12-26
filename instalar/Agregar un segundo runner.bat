@echo off
setlocal
rem (para que se vean las tildes)
chcp 65001 >nul
cd /d "%~dp0"
title Agregar un segundo runner de Jacarandá
if exist "%~dp0instalar.ps1" goto instalar
echo.
echo   Primero hay que extraer todo el archivo .zip: cerrá esta ventana, hacé clic
echo   derecho en instalar-jacaranda.zip, elegí "Extraer todo" y abrí este archivo
echo   desde la carpeta que se crea.
echo.
pause
exit /b 1

:instalar
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1" -Segundo
echo.
pause
