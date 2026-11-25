@echo off
rem Aesthetic Lifestyle Touch - one double-click start (website + API on this computer).
title Aesthetic Lifestyle Touch
cd /d "%~dp0"
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -match 'Wi-?Fi' -and $_.IPAddress -notlike '169.*' } | Select-Object -First 1).IPAddress"`) do set MYIP=%%i
echo.
echo  ============================================================
echo   PHONE LINK (phone must be on the SAME Wi-Fi):
if defined MYIP (echo     http://%MYIP%:5500) else (echo     Wi-Fi not found - connect to Wi-Fi first)
echo  ============================================================
echo.
echo  Website : http://localhost:5500
echo  API     : http://localhost:4000
echo  Stop    : close this window (or press Ctrl+C)
echo.
if not exist "server\node_modules" (
  echo  First run: installing packages...
  pushd server
  call npm install
  popd
)
rem API server in its own window
start "ALT API (port 4000)" /d "%~dp0server" cmd /k "node server.js"
rem Open the browser after a few seconds
start "" cmd /c "timeout /t 4 >nul & start http://localhost:5500"
rem Website on port 5500 (this window)
node .claude\dev-server.js
pause
