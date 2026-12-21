@echo off
rem Double-click to remove the Reactor service. Your accounts and settings stay in the dashboard.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0manage.ps1" -Action uninstall
