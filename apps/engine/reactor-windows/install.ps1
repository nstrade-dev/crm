# NS Trade Reactor - Windows installer.
# Runs Bot -> Reaction and Bot -> Security as a Windows service that starts on boot.
# Started by install.bat. Safe to run again: it only fills in what is missing and restarts the service.
param([string]$NodePath = '')
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Service = 'NSTradeReactor'
$Logs = Join-Path $Here 'logs'
$EnvFile = Join-Path $Here '.env'

function Say($text) { Write-Host ''; Write-Host $text -ForegroundColor White }
function Ok($text) { Write-Host "  [ok] $text" -ForegroundColor Green }
function Warn($text) { Write-Host "  [!]  $text" -ForegroundColor Yellow }
function Fail($text) { Write-Host ''; Write-Host $text -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }

# Where node.exe is. Checked in your normal window first (where "node -v" works for you), because the administrator
# window can have a different PATH. Then the usual install folders: the Node installer, nvm, Volta, Scoop, Chocolatey.
function NodeVersion($exe) {
  # Reads "v22.11.0" from node -v. (No quotes passed to node: Windows PowerShell 5.1 mangles them.)
  try { $v = "$(& $exe -v 2>$null)".Trim() } catch { return 0 }
  if ($v -match '^v(\d+)\.') { return [int]$Matches[1] }
  return 0
}
function FindNode {
  $candidates = @()
  if ($NodePath) { $candidates += $NodePath }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $candidates += $cmd.Source }
  try { $candidates += @(where.exe node 2>$null) } catch {}
  $candidates += @(
    "$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe", "$env:LOCALAPPDATA\Programs\nodejs\node.exe",
    "$env:NVM_SYMLINK\node.exe", "$env:ProgramData\chocolatey\bin\node.exe", "$env:LOCALAPPDATA\Volta\bin\node.exe",
    "$env:ProgramFiles\Volta\node.exe", "$env:USERPROFILE\scoop\apps\nodejs\current\node.exe", "$env:USERPROFILE\scoop\apps\nodejs-lts\current\node.exe",
    'C:\nstrade\node\node.exe', 'C:\node\node.exe'
  )
  foreach ($root in @("$env:NVM_HOME", "$env:APPDATA\nvm", "$env:LOCALAPPDATA\fnm\node-versions")) {
    if ($root -and (Test-Path $root)) { $candidates += @(Get-ChildItem $root -Recurse -Filter node.exe -Depth 3 -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | ForEach-Object { $_.FullName }) }
  }
  foreach ($c in $candidates) {
    if ($c -and (Test-Path $c) -and ((NodeVersion $c) -ge 22)) { return (Resolve-Path $c).Path }
  }
  foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { return (Resolve-Path $c).Path } }
  return $null
}
function NodeMajor { $n = FindNode; if ($n) { return (NodeVersion $n) }; return 0 }

# Installing a service needs administrator rights: ask for them once, passing along the node.exe found here.
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  $found = FindNode
  $pass = if ($found) { " -NodePath `"$found`"" } else { '' }
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`"$pass"
  exit
}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Set-Location $Here   # the administrator window starts in C:\Windows\System32
New-Item -ItemType Directory -Force -Path $Logs | Out-Null

# --- 1. Node.js ---------------------------------------------------------------
Say '1/4  Checking Node.js'
if ((NodeMajor) -lt 22) {
  Write-Host '  Could not find Node.js 22 by itself.'
  Write-Host '  If it is installed: open a normal Command Prompt, type  where node  and paste the path it shows.'
  $typed = (Read-Host '  Path to node.exe (or press Enter to install Node.js 22 now)').Trim().Trim('"')
  if ($typed) { $NodePath = $typed }
}
if ((NodeMajor) -lt 22) {
  Warn 'Installing Node.js 22 (needed to run the Reactor)'
  $release = (Invoke-RestMethod 'https://nodejs.org/dist/index.json') | Where-Object { $_.version -like 'v22.*' } | Select-Object -First 1
  $msi = Join-Path $env:TEMP "node-$($release.version)-x64.msi"
  Invoke-WebRequest "https://nodejs.org/dist/$($release.version)/node-$($release.version)-x64.msi" -OutFile $msi -UseBasicParsing
  Start-Process msiexec.exe -Wait -ArgumentList "/i `"$msi`" /qn /norestart"
  Remove-Item $msi -ErrorAction SilentlyContinue
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
$NodeExe = FindNode
if ((NodeMajor) -lt 22) {
  $seen = if ($NodeExe) { "Found $NodeExe, version $(& $NodeExe -v 2>$null)." } else { 'No node.exe found.' }
  Fail "Node.js 22 or newer is needed. $seen Install it from https://nodejs.org, then run install.bat again."
}
Ok "Node.js $(& $NodeExe -v) ($NodeExe)"

# --- 2 + 3. Connection, tested; asks again until it works ---------------------
function AskConnection {
  Write-Host '  Find these in Supabase -> Project Settings -> API (the same values the NS Trade engine uses).'
  do {
    $url = ((Read-Host '  Project URL') -replace '^\s*SUPABASE_URL\s*=', '' -replace '[\s"'']', '').TrimEnd('/')
    # A link copied from the browser (supabase.com/dashboard/project/<name>) becomes the project URL.
    if ($url -match 'supabase\.com/dashboard/project/([a-z0-9]+)') { $url = "https://$($Matches[1]).supabase.co"; Write-Host "  Using $url" }
    if ($url -match '^[a-z0-9]{20}$') { $url = "https://$url.supabase.co"; Write-Host "  Using $url" }
  } until ($url -match '^https?://\S+$')
  do {
    $secure = Read-Host '  Service role key (hidden, right-click to paste, then Enter)' -AsSecureString
    $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
    # Clean up what often sneaks in with a paste: spaces, line breaks, quotes, or the whole "SUPABASE_SERVICE_KEY=..." line.
    $key = ($key -replace '^\s*SUPABASE_SERVICE_KEY\s*=', '') -replace '[\s"'']', ''
    if ($key.Length -le 20) { Write-Host '  That looks empty or too short. Try pasting again.' -ForegroundColor Yellow }
  } until ($key.Length -gt 20)
  Set-Content -Path $EnvFile -Value "SUPABASE_URL=$url`r`nSUPABASE_SERVICE_KEY=$key" -Encoding ASCII
  # Only administrators and the service itself may read it.
  icacls $EnvFile /inheritance:r /grant:r 'Administrators:F' 'SYSTEM:F' | Out-Null
  Ok "Saved to .env ($($key.Length) characters, starts with $($key.Substring(0, 3))..., ends with ...$($key.Substring($key.Length - 4)); readable by administrators only)"
}
function TestConnection {
  # Node may print harmless warnings; don't let Windows PowerShell treat them as a failure.
  $ErrorActionPreference = 'Continue'
  $out = (& $NodeExe (Join-Path $Here 'reactor.mjs') --check 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -and $_ -notmatch 'ExperimentalWarning|--trace' }) -join ' '
  $script:CheckCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  return $out
}

Say '2/4  Connecting to your database'
# Other bots on this VPS may have Supabase settings saved in Windows itself. Say so: the Reactor ignores them.
foreach ($name in 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY') {
  foreach ($scope in 'Machine', 'User') {
    $value = [Environment]::GetEnvironmentVariable($name, $scope)
    if ($value) {
      $shown = if ($name -eq 'SUPABASE_URL') { $value } else { "a key ending in ...$($value.Substring([Math]::Max(0, $value.Length - 4)))" }
      Warn "Windows already has $name set ($scope): $shown. That is for your other bots; the Reactor ignores it and uses its own .env."
    }
  }
}
if (Test-Path $EnvFile) { Ok 'Using the saved settings in .env' } else { AskConnection }

Say '3/4  Testing the connection'
for (;;) {
  $check = TestConnection
  if ($script:CheckCode -eq 0) { Ok $check; break }
  Write-Host "  $check" -ForegroundColor Red
  $again = Read-Host '  Enter the URL and key again? (Y = yes, N = stop)'
  if ($again -notmatch '^[Yy]') { Fail 'Stopped. Run install.bat again when ready.' }
  AskConnection
}

# --- 4. Service ---------------------------------------------------------------
Say '4/4  Running the Reactor in the background'
function FindNssm {
  $found = Get-Command nssm -ErrorAction SilentlyContinue
  if ($found) { return $found.Source }
  foreach ($p in @("$env:ProgramData\chocolatey\bin\nssm.exe", (Join-Path $Here 'nssm.exe'), 'C:\nstrade\nssm.exe')) { if (Test-Path $p) { return $p } }
  if (Get-Command choco -ErrorAction SilentlyContinue) {
    Warn 'Installing NSSM (keeps the Reactor running as a service)'
    choco install nssm -y --no-progress | Out-Null
    $found = Get-Command nssm -ErrorAction SilentlyContinue
    if ($found) { return $found.Source }
    if (Test-Path "$env:ProgramData\chocolatey\bin\nssm.exe") { return "$env:ProgramData\chocolatey\bin\nssm.exe" }
  }
  return $null
}
$Nssm = FindNssm
$Log = Join-Path $Logs 'reactor.log'

if ($Nssm) {
  if (Get-Service $Service -ErrorAction SilentlyContinue) { & $Nssm stop $Service | Out-Null } else { & $Nssm install $Service $NodeExe | Out-Null }
  & $Nssm set $Service Application $NodeExe | Out-Null
  & $Nssm set $Service AppParameters 'reactor.mjs' | Out-Null
  & $Nssm set $Service AppDirectory $Here | Out-Null
  & $Nssm set $Service DisplayName 'NS Trade Reactor' | Out-Null
  & $Nssm set $Service Description 'Bot -> Reaction and Bot -> Security for the NS Trade dashboard' | Out-Null
  & $Nssm set $Service AppStdout $Log | Out-Null
  & $Nssm set $Service AppStderr $Log | Out-Null
  & $Nssm set $Service AppRotateFiles 1 | Out-Null
  & $Nssm set $Service AppRotateOnline 1 | Out-Null
  & $Nssm set $Service AppRotateBytes 10485760 | Out-Null
  & $Nssm set $Service AppRestartDelay 5000 | Out-Null
  & $Nssm set $Service Start SERVICE_AUTO_START | Out-Null
  & $Nssm start $Service | Out-Null
  Set-Content -Path (Join-Path $Here '.runner') -Value "nssm|$Nssm" -Encoding ASCII
  Ok 'Running as the Windows service "NSTradeReactor" (starts by itself after a reboot)'
} else {
  # No NSSM: a scheduled task that starts at boot and restarts the Reactor if it stops.
  # The runner uses the exact node.exe found above: the system account may not have Node on its PATH.
  Set-Content -Path (Join-Path $Here 'run.cmd') -Encoding ASCII -Value @"
@echo off
rem Keeps the Reactor running, restarting it 5 seconds after it stops. Written by install.ps1.
cd /d "%~dp0"
if not exist logs mkdir logs
:loop
"$NodeExe" reactor.mjs >> logs\reactor.log 2>&1
timeout /t 5 /nobreak >nul
goto loop
"@
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$(Join-Path $Here 'run.cmd')`"" -WorkingDirectory $Here
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
  Unregister-ScheduledTask -TaskName $Service -Confirm:$false -ErrorAction SilentlyContinue
  Register-ScheduledTask -TaskName $Service -Action $action -Trigger $trigger -Settings $settings -User 'SYSTEM' -RunLevel Highest | Out-Null
  Start-ScheduledTask -TaskName $Service
  Set-Content -Path (Join-Path $Here '.runner') -Value 'task' -Encoding ASCII
  Ok 'Running as the scheduled task "NSTradeReactor" (starts by itself after a reboot)'
}

Say 'Done. Open the dashboard -> Bot -> Reaction: the top right should say "Reactor online" within 30 seconds.'
Write-Host '  See what it is doing: double-click logs.bat'
Write-Host '  Restart it:           double-click restart.bat'
Read-Host 'Press Enter to close'
