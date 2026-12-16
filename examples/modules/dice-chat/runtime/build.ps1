param(
  [Parameter(Mandatory = $true)][string]$DiceSource,
  [string]$OutputDirectory = "$PSScriptRoot/build"
)
$ErrorActionPreference = 'Stop'
$include = (Resolve-Path -LiteralPath (Join-Path $DiceSource 'Dice')).Path
if (-not (Test-Path -LiteralPath (Join-Path $include 'json.hpp'))) {
  throw 'Dice source must contain Dice/json.hpp'
}
$vswhere = "${env:ProgramFiles(x86)}/Microsoft Visual Studio/Installer/vswhere.exe"
$installation = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $installation) { throw 'Visual Studio C++ x64 build tools are required' }
$vcvars = Join-Path $installation 'VC/Auxiliary/Build/vcvars64.bat'
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$destination = (Resolve-Path -LiteralPath $OutputDirectory).Path
$source = Join-Path $PSScriptRoot 'host.cpp'
$batch = Join-Path $destination 'compile.cmd'
$arguments = Join-Path $destination 'compile.rsp'
"/nologo /std:c++17 /EHsc /MT /O2 /W4 /utf-8 /I`"$include`" `"$source`" /Fe:`"$destination/dice-host.exe`" /Fo:`"$destination/host.obj`" /link /INCREMENTAL:NO" |
  Set-Content -LiteralPath $arguments -Encoding Unicode
@"
@echo off
call "$vcvars" >nul
if errorlevel 1 exit /b 1
cl @compile.rsp
"@ | Set-Content -LiteralPath $batch -Encoding ascii
Push-Location -LiteralPath $destination
try { & $env:ComSpec /d /c compile.cmd }
finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw "C++ build failed with exit $LASTEXITCODE" }
$runtimeDirectory = Join-Path $destination 'runtime'
New-Item -ItemType Directory -Force -Path $runtimeDirectory | Out-Null
foreach ($name in @('server.mjs', 'setup.mjs')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $runtimeDirectory
}
$moduleRoot = Split-Path -Parent $PSScriptRoot
foreach ($name in @('dice-bridge-connector.mjs', 'DICE-BRIDGE-README.md', 'DICE-BRIDGE-README.zh-CN.md')) {
  Copy-Item -LiteralPath (Join-Path $moduleRoot $name) -Destination $destination
}
Write-Output (Join-Path $destination 'dice-host.exe')
