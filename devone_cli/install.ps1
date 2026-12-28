# Adds the "DevOne" command by writing a small shim next to the npm global commands,
# a folder that is already on PATH. Run once, and again if you move this repo.
$app    = Split-Path $PSScriptRoot -Parent
$python = Join-Path $app "myvenv\Scripts\python.exe"
$launch = Join-Path $PSScriptRoot "launch.py"
$shim   = Join-Path (npm prefix -g) "DevOne.cmd"

Set-Content -Path $shim -Encoding oem -Value "@`"$python`" `"$launch`" %*"
Write-Host "Installed: $shim"
