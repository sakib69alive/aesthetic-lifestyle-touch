# Full website copy: the whole project plus a fresh, consistent copy of the database, in one zip.
# Works while the site is running. Saved in ..\ALT-full-backups (next to the project folder).
$ErrorActionPreference = 'Stop'
$root   = Split-Path -Parent $PSScriptRoot
$stamp  = Get-Date -Format 'yyyyMMdd-HHmmss'
$outDir = Join-Path (Split-Path -Parent $root) 'ALT-full-backups'
$work   = Join-Path $env:TEMP "alt-full-$stamp"
New-Item -ItemType Directory -Force $outDir, $work | Out-Null

Write-Host '1/3  Copying the database safely...'
$snap = Join-Path $work '_snapshot'
Push-Location (Join-Path $root 'server')
node backup.js $snap
if ($LASTEXITCODE -ne 0) { Pop-Location; throw 'The database copy failed. The site data was NOT backed up.' }
Pop-Location
$db = Get-ChildItem -Path $snap -Recurse -Filter 'store.sqlite' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $db) { throw 'No database copy was made.' }

Write-Host '2/3  Copying the website files...'
$tree = Join-Path $work 'AESTHETIC LIFESTYLE TOUCH'
robocopy $root $tree /E /XD node_modules backups /XF payments.sqlite payments.sqlite-wal payments.sqlite-shm /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw 'Copying the website files failed.' }
Copy-Item $db.FullName (Join-Path $tree 'server\payments.sqlite')
@"
Aesthetic Lifestyle Touch - full website copy ($stamp)

To use it on another PC:
1. Unzip this folder anywhere.
2. Install Node.js (version 24 or newer) if the PC does not have it.
3. Open the 'server' folder in a terminal and run:  npm install
4. Double-click  Start Aesthetic Lifestyle Touch.bat

server\payments.sqlite already holds your customers, orders, products, uploaded photos, page edits and Finance.
server\.env holds your private settings (admin login, keys). Keep this zip private.
"@ | Set-Content -Encoding UTF8 (Join-Path $tree 'RESTORE-README.txt')

Write-Host '3/3  Making the zip...'
$zip = Join-Path $outDir "ALT-full-$stamp.zip"
Compress-Archive -Path (Join-Path $tree '*') -DestinationPath $zip -CompressionLevel Optimal
Remove-Item -Recurse -Force $work
$mb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host ''
Write-Host "DONE.  $zip  ($mb MB)" -ForegroundColor Green
Write-Host 'Copy it to a USB drive or a private cloud drive. It contains private data.'
