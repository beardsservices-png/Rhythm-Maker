# install-tv-app.ps1 -- puts the BHS StudioView app on the Android TV over Wi-Fi (ADB).
#
# On the laptop, in PowerShell (no admin needed):
#   irm https://rhythm-maker-production.up.railway.app/apps/install-tv-app.ps1 | iex
#
# The TV must be on, on the same network as the laptop, with USB debugging on
# (Settings > Device Preferences > About: press Build 7 times; then Developer options >
# USB debugging). The first time, the TV asks "Allow USB debugging?": tick Always allow,
# press OK. No cable is needed. Running it again updates the app.
# To skip the network search, set the TV's address first:  $env:TV_IP = '192.168.x.x'
#
# Leaves nothing on the laptop except ADB itself (the APK is downloaded to TEMP and deleted).

& {
$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$site = 'https://rhythm-maker-production.up.railway.app'
$pkg = 'com.bhs.studioview'

function Say([string]$t) { Write-Host "  $t" }
function Fail([string]$t) { Write-Host "  $t" -ForegroundColor Red }

function Find-Adb {
  $c = Get-Command adb -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $spots = @("$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe", "$env:LOCALAPPDATA\Microsoft\WinGet\Links\adb.exe")
  $spots += @(Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Filter adb.exe -Recurse -ErrorAction SilentlyContinue |
              ForEach-Object { $_.FullName })
  foreach ($p in $spots) { if ($p -and (Test-Path $p)) { return $p } }
  return $null
}

function Find-Tv([string]$adb) {
  # 1. A TV that ADB is already connected to.
  $known = @(& $adb devices 2>$null | Select-String -Pattern '^(\S+:5555)\s+device\b' |
             ForEach-Object { $_.Matches[0].Groups[1].Value })
  if ($known.Count -gt 0) { return $known[0] }
  # 2. An address given in TV_IP.
  if ($env:TV_IP) { return "$($env:TV_IP):5555" }
  # 3. Anything on the laptop's network answering on the ADB port.
  $nets = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' -and $_.PrefixLength -ge 16 } |
            ForEach-Object { ($_.IPAddress -split '\.')[0..2] -join '.' } | Select-Object -Unique)
  foreach ($net in $nets) {
    Say "Looking for the TV on $net.x ..."
    $tries = foreach ($i in 1..254) {
      $c = New-Object Net.Sockets.TcpClient
      try { $null = $c.BeginConnect("$net.$i", 5555, $null, $null) } catch { }
      [pscustomobject]@{ ip = "$net.$i"; c = $c }
    }
    Start-Sleep -Milliseconds 1500
    $hit = $tries | Where-Object { $_.c.Connected } | Select-Object -First 1
    $tries | ForEach-Object { try { $_.c.Close() } catch { } }
    if ($hit) { return "$($hit.ip):5555" }
  }
  return $null
}

Write-Host ''
Write-Host 'BHS StudioView -> the TV' -ForegroundColor Yellow

$adb = Find-Adb
if (-not $adb) {
  Say 'Installing ADB (Google platform tools) with winget ...'
  winget install --id Google.PlatformTools -e --accept-source-agreements --accept-package-agreements --disable-interactivity | Out-Null
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  $adb = Find-Adb
}
if (-not $adb) { Fail 'Could not find or install ADB.'; return }
Say "ADB: $adb"

$tv = Find-Tv $adb
if (-not $tv) { Fail 'No TV found. Is it on, on this network, with USB debugging on? (Or set $env:TV_IP and run this again.)'; return }
Say "TV: $tv"

$null = & $adb connect $tv 2>&1
$state = ''
for ($i = 0; $i -lt 45; $i++) {
  $state = (& $adb -s $tv get-state 2>&1 | Out-String).Trim()
  if ($state -eq 'device') { break }
  if ($i -eq 1) { Say 'If the TV asks "Allow USB debugging?", tick Always allow and press OK.' }
  Start-Sleep -Seconds 1
  if ($i % 10 -eq 9) { $null = & $adb connect $tv 2>&1 }
}
if ($state -ne 'device') { Fail "The TV did not let the laptop in: $state"; return }

$apk = Join-Path $env:TEMP 'StudioView.apk'
Say 'Downloading the app ...'
try { Invoke-WebRequest "$site/apps/StudioView.apk" -OutFile $apk -UseBasicParsing }
catch { Fail "Download failed: $($_.Exception.Message)"; return }

Say 'Installing it on the TV ...'
$out = & $adb -s $tv install -r $apk 2>&1 | Out-String
if ($out -match 'UPDATE_INCOMPATIBLE|signatures do not match|INCONSISTENT_CERTIFICATES') {
  Say 'Replacing the older copy (the TV will ask for the Studio password once more) ...'
  $null = & $adb -s $tv uninstall $pkg 2>&1
  $out = & $adb -s $tv install $apk 2>&1 | Out-String
}
Remove-Item $apk -Force -ErrorAction SilentlyContinue
if ($out -notmatch 'Success') { Fail "The install did not work:`n$out"; return }

$null = & $adb -s $tv shell am start -n "$pkg/.MainActivity" 2>&1
Write-Host ''
Write-Host '  Done. StudioView is open on the TV and sits in its app row.' -ForegroundColor Green
Say 'First time only: sign in on the TV with the Studio password.'
Say 'On the PC: open the Studio, open a song, press TV. Sound comes from the PC.'
Say 'On the TV: hold Back (or Circle) for the app menu: reload, address, close.'
}
