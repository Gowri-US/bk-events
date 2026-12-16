# Runs a BK Events Flutter app on the phone using API_BASE from the ONE file: bk_events_vendor_app\.env
#   .\scripts\run-phone.ps1            -> vendor app
#   .\scripts\run-phone.ps1 customer   -> customer app
# Wi-Fi changed? Edit API_BASE in bk_events_vendor_app\.env only. (The API finds its own Wi-Fi IP for uploads — no backend edit.)
param([ValidateSet('vendor', 'customer')] [string] $App = 'vendor')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root 'bk_events_vendor_app\.env'
if (-not (Test-Path $envFile)) { throw "Missing $envFile (needs a line: API_BASE=http://<laptop-ip>:3000/api/v1)" }

$api = (Get-Content $envFile | Where-Object { $_ -match '^\s*API_BASE\s*=' } | Select-Object -First 1) -replace '^\s*API_BASE\s*=\s*', ''
if (-not $api) { throw "No API_BASE line in $envFile" }

# Warn if .env points at an IP this laptop no longer has (Wi-Fi changed but .env not updated).
$host_ = ([Uri]$api).Host
$mine = (Get-NetIPAddress -AddressFamily IPv4).IPAddress
if ($host_ -ne '10.0.2.2' -and $mine -notcontains $host_) {
    $now = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } |
        Select-Object -First 1 -ExpandProperty IPv4Address | Select-Object -ExpandProperty IPAddress
    Write-Host "WARNING: .env says $host_ but this laptop's Wi-Fi IP is now $now. Update API_BASE in $envFile" -ForegroundColor Yellow
}
Write-Host "API_BASE=$api" -ForegroundColor Cyan

# Flutter build temp files go to D: (C: is nearly full).
New-Item -ItemType Directory -Force 'D:\tmp' | Out-Null
$env:TEMP = 'D:\tmp'; $env:TMP = 'D:\tmp'

$dir = if ($App -eq 'vendor') { 'bk_events_vendor_app' } else { 'bk_events_app' }
Set-Location (Join-Path $root $dir)
flutter run "--dart-define-from-file=$envFile"
