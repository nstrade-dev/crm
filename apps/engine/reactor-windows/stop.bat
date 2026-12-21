@echo off
rem Double-click to stop the Reactor. It starts again after a reboot, or with restart.bat.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0manage.ps1" -Action stop
