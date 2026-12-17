@echo off
rem Builds Project Hail Mary and opens it so it can be installed as an app on this computer.
rem After installing, it opens from the Start menu and works with no connection;
rem this window is only needed while installing (or to install a newer version).
title Project Hail Mary
cd /d "%~dp0"
where npm >nul 2>nul || (echo Node.js is needed: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Preparing for the first time...
  call npm install || (pause & exit /b 1)
)
echo.
echo  Opening Project Hail Mary...
echo  In the browser, choose "Install on this device" on the first screen,
echo  or click the install icon at the right of the address bar.
echo  Then you can close this window.
echo.
call npm run app
