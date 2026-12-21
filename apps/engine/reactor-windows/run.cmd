@echo off
rem Used only when NSSM is not available: keeps the Reactor running, restarting it 5 seconds after it stops.
cd /d "%~dp0"
if not exist logs mkdir logs
:loop
node reactor.mjs >> logs\reactor.log 2>&1
timeout /t 5 /nobreak >nul
goto loop
