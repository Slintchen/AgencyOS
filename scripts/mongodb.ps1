param([ValidateSet('start','stop','status')][string]$Action = 'status')
$ErrorActionPreference = 'Stop'
& node (Join-Path $PSScriptRoot 'mongodb.mjs') $Action
exit $LASTEXITCODE
