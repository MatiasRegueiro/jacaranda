@echo off
setlocal
cd /d "%~dp0"
title Agregar un segundo runner de Jacaranda
if exist "%~dp0instalar.ps1" goto instalar
echo.
echo   Primero hay que extraer todo el archivo .zip: cerra esta ventana, hace clic
echo   derecho en instalar-jacaranda.zip, elegi "Extraer todo" y abri este archivo
echo   desde la carpeta que se crea.
echo.
pause
exit /b 1

:instalar
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1" -Segundo
echo.
pause
