# Runs on Ike's Windows laptop next to the recorder container (threat-city-recorder on 127.0.0.1:7860).
# Starts a Cloudflare quick tunnel (no Cloudflare account needed), tells Threat City the tunnel's
# address, and tells it again every 5 minutes. If the tunnel stops, it starts a new one and reports
# the new address. Nobody copies an address by hand (Ike, 1 Jan 2027).
#
# One-time setup:   powershell -ExecutionPolicy Bypass -File laptop-tunnel.ps1 -Setup
#   Makes a random key in %USERPROFILE%\.threat-city\recorder.key (readable by this user only) and
#   prints its SHA-256 fingerprint. Send only the fingerprint, never the key.
# Normal run:       powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File laptop-tunnel.ps1
param([switch]$Setup)
$ErrorActionPreference = 'Continue'
$Dir      = Join-Path $env:USERPROFILE '.threat-city'
$KeyFile  = Join-Path $Dir 'recorder.key'
$LogFile  = Join-Path $Dir 'tunnel.log'
$Endpoint = 'https://zrzcjwnqibgowgodeimx.supabase.co/functions/v1/recorder-register'
$Local    = 'http://127.0.0.1:7860'

function Fingerprint([string]$text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($text)) | ForEach-Object { $_.ToString('x2') }) -join ''
}

if ($Setup) {
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  if (-not (Test-Path $KeyFile)) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $key = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
    Set-Content -Path $KeyFile -Value $key -NoNewline -Encoding ascii
    # This user only: drop inherited access, then grant the current user read and write.
    icacls $KeyFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
  }
  $key = (Get-Content $KeyFile -Raw).Trim()
  Write-Output ("Fingerprint (send this, not the key): " + (Fingerprint $key))
  exit 0
}

if (-not (Test-Path $KeyFile)) { Write-Output "No key yet: run with -Setup first."; exit 1 }
$Key = (Get-Content $KeyFile -Raw).Trim()
function Log([string]$m) { Add-Content -Path $LogFile -Value ((Get-Date).ToUniversalTime().ToString('s') + 'Z ' + $m) }

function Register([string]$url) {
  try {
    $r = Invoke-RestMethod -Method Post -Uri $Endpoint -TimeoutSec 30 -ContentType 'application/json' `
      -Headers @{ 'x-recorder-key' = $Key } -Body (@{ url = $url } | ConvertTo-Json -Compress)
    Log ("registered " + $url + " changed=" + $r.changed)
  } catch { Log ("register failed: " + $_.Exception.Message) }
}

while ($true) {
  $out = Join-Path $Dir 'cloudflared.out'; $err = Join-Path $Dir 'cloudflared.err'
  Remove-Item $out, $err -ErrorAction SilentlyContinue
  $p = Start-Process -FilePath 'cloudflared' -ArgumentList @('tunnel', '--no-autoupdate', '--url', $Local) `
        -RedirectStandardOutput $out -RedirectStandardError $err -WindowStyle Hidden -PassThru
  $url = $null
  for ($i = 0; $i -lt 60 -and -not $url; $i++) {
    Start-Sleep -Seconds 1
    $text = (Get-Content $err, $out -Raw -ErrorAction SilentlyContinue) -join "`n"
    $m = [regex]::Match($text, 'https://[a-z0-9-]+\.trycloudflare\.com')
    if ($m.Success) { $url = $m.Value }
  }
  if ($url) {
    Log ("tunnel up at " + $url)
    Start-Sleep -Seconds 5
    while (-not $p.HasExited) {
      Register $url
      for ($s = 0; $s -lt 300 -and -not $p.HasExited; $s += 5) { Start-Sleep -Seconds 5 }
    }
  }
  Log "tunnel stopped; starting a new one"
  if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 5
}
