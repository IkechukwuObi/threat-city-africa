# One paste on Ike's Windows laptop, from any folder, to start the Threat City recorder and keep it
# running: starts the recorder container, fetches the tunnel script, and makes a Windows task that
# runs it at every sign-in (and restarts it if it stops). Nothing secret is printed or sent: the key
# stays on the laptop, only its SHA-256 fingerprint is shown so Claude can compare it.
$ErrorActionPreference = 'Continue'
$Dir  = Join-Path $env:USERPROFILE '.threat-city'
$Key  = Join-Path $Dir 'recorder.key'
$Ps1  = Join-Path $Dir 'laptop-tunnel.ps1'
$Task = 'Threat City recorder tunnel'
$Src  = 'https://raw.githubusercontent.com/IkechukwuObi/threat-city-africa/01c153f6b72774988dbe9996089688e809543b32/recorder/laptop-tunnel.ps1'
New-Item -ItemType Directory -Force -Path $Dir | Out-Null

# 1. Recorder container: start it now, and have Docker start it again whenever Docker starts.
if (Get-Command docker -ErrorAction SilentlyContinue) {
  docker start threat-city-recorder | Out-Null
  docker update --restart unless-stopped threat-city-recorder | Out-Null
  Write-Output ("Recorder container: " + (docker inspect -f '{{.State.Status}}' threat-city-recorder 2>$null))
} else { Write-Output 'Docker is not on this PATH: open Docker Desktop first, then paste this again.' }

# 2. Key: reuse the one the 1 Jan setup made (recorder.key, or the key inside tunnel.config.json).
if (-not (Test-Path $Key)) {
  Write-Output 'Looking for the key from 1 Jan (this can take a minute)...'
  $cfg = Get-PSDrive -PSProvider FileSystem | ForEach-Object {
    Get-ChildItem -Path $_.Root -Recurse -Filter tunnel.config.json -ErrorAction SilentlyContinue } | Select-Object -First 1
  if ($cfg) {
    $k = (Get-Content $cfg.FullName -Raw | ConvertFrom-Json).key
    if ($k) { Set-Content -Path $Key -Value $k -NoNewline -Encoding ascii; icacls $Key /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null }
  }
}
if (-not (Test-Path $Key)) {
  $bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  Set-Content -Path $Key -Value (($bytes | ForEach-Object { $_.ToString('x2') }) -join '') -NoNewline -Encoding ascii
  icacls $Key /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
  Write-Output 'Made a new key.'
}
$sha = [Security.Cryptography.SHA256]::Create()
$fp  = ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes((Get-Content $Key -Raw).Trim())) | ForEach-Object { $_.ToString('x2') }) -join ''
Write-Output ("Key fingerprint (safe to share): " + $fp)

# 3. Tunnel script and cloudflared.
Invoke-WebRequest -UseBasicParsing -Uri $Src -OutFile $Ps1
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) { Write-Output 'cloudflared is not installed: run  winget install --id Cloudflare.cloudflared  then paste this again.' }

# 4. Windows task: at sign-in, hidden, restarted if it stops. Replaces any older copy of this task.
$action   = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Ps1`""
$trigger  = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
$who      = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
Register-ScheduledTask -TaskName $Task -Action $action -Trigger $trigger -Settings $settings -Principal $who -Force | Out-Null
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName $Task
Write-Output 'Started. Checking in 45 seconds...'
Start-Sleep -Seconds 45
Get-Content (Join-Path $Dir 'tunnel.log') -Tail 3 -ErrorAction SilentlyContinue
