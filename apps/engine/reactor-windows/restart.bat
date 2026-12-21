@echo off
rem Double-click to restart the Reactor (for example after replacing reactor.mjs with a new version).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0manage.ps1" -Action restart
