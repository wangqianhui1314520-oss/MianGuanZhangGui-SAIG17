@echo off
setlocal
cd /d "%~dp0"
set "EXE=node"
if exist "runtime\node.exe" set "EXE=%~dp0runtime\node.exe"
"%EXE%" control.cjs local
if errorlevel 1 pause
