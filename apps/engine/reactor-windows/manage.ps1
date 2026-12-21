# Restart, stop or remove the NS Trade Reactor. Used by restart.bat, stop.bat and uninstall.bat.
param([ValidateSet('restart', 'stop', 'uninstall')][string]$Action = 'restart')
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Service = 'NSTradeReactor'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Start-Process powershell -Verb RunAs -Wait -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`" -Action $Action"
  exit
}

$runner = Get-Content (Join-Path $Here '.runner') -ErrorAction SilentlyContinue
if (-not $runner) { Write-Host 'Not installed yet: double-click install.bat first.'; Read-Host 'Press Enter to close'; exit 1 }

# The Reactor's own node process (only needed for the scheduled-task setup).
function StopReactorProcess {
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*reactor.mjs*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($runner -like 'nssm|*') {
  $nssm = $runner.Split('|')[1]
  switch ($Action) {
    'restart'   { & $nssm restart $Service | Out-Null }
    'stop'      { & $nssm stop $Service | Out-Null }
    'uninstall' { & $nssm stop $Service | Out-Null; & $nssm remove $Service confirm | Out-Null }
  }
} else {
  Stop-ScheduledTask -TaskName $Service -ErrorAction SilentlyContinue
  StopReactorProcess
  switch ($Action) {
    'restart'   { Start-ScheduledTask -TaskName $Service }
    'uninstall' { Unregister-ScheduledTask -TaskName $Service -Confirm:$false -ErrorAction SilentlyContinue }
  }
}
if ($Action -eq 'uninstall') { Remove-Item (Join-Path $Here '.runner') -ErrorAction SilentlyContinue }

$done = @{ restart = 'Restarted.'; stop = 'Stopped. It starts again after a reboot, or with restart.bat.'; uninstall = 'Removed. Your accounts and settings stay in the dashboard.' }
Write-Host $done[$Action] -ForegroundColor Green
Start-Sleep -Seconds 2
