@echo off
rem Double-click to watch what the Reactor is doing. Close the window to stop watching (the Reactor keeps running).
cd /d "%~dp0"
if not exist logs\reactor.log (echo No log yet. Is the Reactor installed? & pause & exit /b)
powershell -NoProfile -Command "Get-Content logs\reactor.log -Tail 60 -Wait"
