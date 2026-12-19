@echo off
setlocal EnableExtensions
cd /d "%~dp0" || exit /b 1
title AI Chart Studio - Local MT5 - Windows x64
set "NEXT_TELEMETRY_DISABLED=1"
set "CARGO_TARGET_DIR=%CD%\src-tauri\target"
if exist "%USERPROFILE%\.cargo\bin\cargo.exe" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
where.exe npm.cmd >nul 2>&1 || goto missing
where.exe cargo.exe >nul 2>&1 || goto missing
if not exist "node_modules\.bin\tauri.cmd" (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if not exist "src-tauri\binaries\node-x86_64-pc-windows-msvc.exe" (
  call npm.cmd run tauri:fetch-node
  if errorlevel 1 goto failed
)
call npm.cmd run tauri:build
if errorlevel 1 goto failed
call npm.cmd run verify:mt5
if errorlevel 1 goto failed
set "OUTPUT=%CARGO_TARGET_DIR%\release\bundle\nsis"
if not exist "%OUTPUT%\*-setup.exe" goto failed
echo.
echo Build completed. Copy the new setup.exe to the other Windows x64 PC.
dir /b /o:-d "%OUTPUT%\*-setup.exe"
echo %OUTPUT%
pause
exit /b 0

:missing
echo Build PC requires Node.js 22.12+ with npm, Rust MSVC and Visual Studio C++ Build Tools.
:failed
echo Build failed. Do not distribute any previous installer.
pause
exit /b 1
