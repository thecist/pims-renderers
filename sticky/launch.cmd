@echo off
setlocal
set "runtime=%~dp0..\node_modules\electron\dist\electron.exe"
if not exist "%runtime%" set "runtime=%PIMS_ELECTRON%"
if not exist "%runtime%" (
  echo Set PIMS_ELECTRON to the location of Electron 44.
  pause
  exit /b 1
)
start "PIMS Sticky" "%runtime%" "%~dp0window.cjs"
