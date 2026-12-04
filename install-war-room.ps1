# Installs this folder's War Room into your AC Council Studio and opens it.
# Double-click INSTALL-WAR-ROOM.cmd to run it.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$name = 'AC Council Studio.exe'
$studio = $null

function Done($message, $code) { Write-Host ''; Write-Host $message; exit $code }

Write-Host 'Looking for AC Council Studio...'
# 1. A running Studio tells us exactly where it is.
$running = Get-Process -Name 'AC Council Studio' -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
if ($running) { $studio = $running.Path }
# 2. Usual places, then the whole C: drive.
if (-not $studio) {
  $roots = @("$env:USERPROFILE\Desktop", "$env:USERPROFILE\Downloads", "$env:USERPROFILE\Documents", (Split-Path $here -Parent), 'C:\Apps', $env:LOCALAPPDATA, $env:ProgramFiles, 'C:\')
  foreach ($root in $roots) {
    if (-not $root -or -not (Test-Path $root)) { continue }
    $found = Get-ChildItem -Path $root -Filter $name -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $studio = $found.FullName; break }
  }
}
if (-not $studio) {
  $studio = (Read-Host 'Could not find it. Paste the full path to AC Council Studio.exe').Trim('"', ' ')
  if (-not (Test-Path $studio)) { Done ('Not found: ' + $studio) 1 }
}
Write-Host ('Found: ' + $studio)

# Python 3 runs the installer script. The Microsoft Store "python" alias is not a real Python, so test it.
$py = $null; $pyArgs = @()
foreach ($candidate in 'py -3', 'python', 'python3') {
  $parts = $candidate -split ' '
  $cmd = Get-Command $parts[0] -ErrorAction SilentlyContinue
  if (-not $cmd) { continue }
  $extra = @($parts | Select-Object -Skip 1)
  $ErrorActionPreference = 'Continue'
  try { $version = & $cmd.Source @extra --version 2>&1 | Out-String } catch { $version = '' }
  $ok = ($LASTEXITCODE -eq 0) -and ($version -match 'Python 3')
  $ErrorActionPreference = 'Stop'
  if ($ok) { $py = $cmd.Source; $pyArgs = $extra; break }
}
if (-not $py) {
  Write-Host 'Python 3 is needed for the installer. Installing it with winget...'
  winget install -e --id Python.Python.3.12 --accept-source-agreements --accept-package-agreements
  Done 'Python was installed. Close this window and double-click INSTALL-WAR-ROOM.cmd again.' 1
}

# Studio must be closed while its files are replaced.
$open = Get-Process -Name 'AC Council Studio' -ErrorAction SilentlyContinue
if ($open) {
  Write-Host 'Closing Studio...'
  $open | Stop-Process -Force
  Start-Sleep -Seconds 3
}

Write-Host 'Installing the War Room update...'
& $py @pyArgs (Join-Path $here 'integrate.py') $studio
if ($LASTEXITCODE -ne 0) { Done 'Install failed. Copy the error above and send it to Claude.' 1 }

Write-Host 'Opening Studio...'
Start-Process -FilePath $studio
Done 'Done. Studio is opening with the update.' 0
