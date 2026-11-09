param([switch]$Start)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$projectRoot = Split-Path -Parent $PSScriptRoot
$installRoot = Join-Path $projectRoot '.tools/mongodb'
New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
$version = '8.0.34'
$url = 'https://fastdl.mongodb.org/windows/mongodb-windows-x86_64-8.0.34.zip'
$expectedHash = '6b021a0864494e4decf278b36477a29eb36072432773e4e62c2f42c302630db0'
$archive = Join-Path $installRoot "mongodb-$version.zip"
$binary = Get-ChildItem -LiteralPath $installRoot -Recurse -Filter mongod.exe -File | Select-Object -First 1
if (-not $binary) {
    if (-not (Test-Path -LiteralPath $archive)) {
        Write-Output "Downloading MongoDB Community $version from the official distribution..."
        Invoke-WebRequest -Uri $url -OutFile $archive
    }
    $actualHash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) { throw 'MongoDB download SHA-256 mismatch. The archive was not executed.' }
    Write-Output 'SHA-256 verified. Extracting project-local MongoDB...'
    Expand-Archive -LiteralPath $archive -DestinationPath $installRoot -Force
    $binary = Get-ChildItem -LiteralPath $installRoot -Recurse -Filter mongod.exe -File | Select-Object -First 1
}
if (-not $binary) { throw 'mongod.exe was not found after extraction' }
@{ version = $version; binary = $binary.FullName; source = $url; sha256 = $expectedHash } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $installRoot 'install.json') -Encoding UTF8
& $binary.FullName --version | Select-Object -First 4
if ($LASTEXITCODE -ne 0) { throw 'MongoDB binary could not be run' }
if ($Start) { & node (Join-Path $PSScriptRoot 'mongodb.mjs') start }
