@echo off
setlocal
cd /d "%~dp0"
title Publish Project Hail Mary online
echo.
echo   PROJECT HAIL MARY - put it online, free
echo   ---------------------------------------
echo   This sends the app's CODE to your GitHub repository. GitHub then hosts it
echo   at a link anyone can open. Your own plan, files and settings are NOT sent.
echo.
echo   Before this, on github.com (one time):
echo     1. Sign in, click + (top right), New repository.
echo     2. Name it project-hail-mary, choose Public, and click Create repository.
echo     3. Copy its address, e.g. https://github.com/yourname/project-hail-mary
echo.
where git >nul 2>nul
if errorlevel 1 (
  echo   Git is needed first: https://git-scm.com/download/win
  pause
  exit /b 1
)
set /p REPO=  Paste your repository address here and press Enter: 
if "%REPO%"=="" exit /b 1
git remote remove origin >nul 2>nul
git remote add origin %REPO%
echo.
echo   Sending... (a GitHub sign-in window may open: sign in there)
git push -u origin master
if errorlevel 1 (
  echo.
  echo   The push did not go through. Check the address and that you signed in, then run this again.
  pause
  exit /b 1
)
echo.
echo   Sent. Last step, on github.com, in your repository:
echo     Settings, Pages, and under "Build and deployment" set Source to "GitHub Actions".
echo   Then open the Actions tab: when the run turns green (about 2 minutes),
echo   your link is  https://YOURNAME.github.io/project-hail-mary/
echo   and the single file is  https://YOURNAME.github.io/project-hail-mary/project-hail-mary.html
echo.
echo   To publish a newer version later, just run this file again.
pause
