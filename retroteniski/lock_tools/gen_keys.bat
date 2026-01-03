@echo off
setlocal enabledelayedexpansion

echo ==============================
echo  Ed25519 Key Generator (v1)
echo ==============================
echo.

REM 1) If Node is installed and in PATH
where node >nul 2>nul
if %errorlevel%==0 (
  echo [OK] Found Node in PATH.
  node gen_keys.js > keys_output.txt
  goto :done
)

REM 2) Try portable Node in common locations
set NODE_EXE=
if exist "%~dp0node-portable\node.exe" set NODE_EXE=%~dp0node-portable\node.exe
if not defined NODE_EXE if exist "C:\node-portable\node.exe" set NODE_EXE=C:\node-portable\node.exe
if not defined NODE_EXE if exist "%USERPROFILE%\node-portable\node.exe" set NODE_EXE=%USERPROFILE%\node-portable\node.exe

if defined NODE_EXE (
  echo [OK] Found portable Node: "!NODE_EXE!"
  "!NODE_EXE!" gen_keys.js > keys_output.txt
  goto :done
)

echo [ERROR] Node.js not found.
echo.
echo OPTION A (recommended): Install Node LTS from https://nodejs.org
echo OPTION B: Download portable node zip and place node.exe at:
echo   - %~dp0node-portable\node.exe
echo   OR C:\node-portable\node.exe
echo.
pause
exit /b 1

:done
echo.
echo [OK] Keys generated to: %~dp0keys_output.txt
echo IMPORTANT: Keep PRIVATE_KEY_B64 offline. Put only PUBLIC_KEY_B64 into server .env
echo.
type keys_output.txt
echo.
pause
endlocal
