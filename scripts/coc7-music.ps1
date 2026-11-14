param(
  [ValidateSet('install','start','stop','status')][string]$Action='status',
  [ValidateRange(1024,65535)][int]$Port=3004
)
$ErrorActionPreference='Stop'
$musicRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$musicRuntime=[IO.Path]::GetFullPath((Join-Path $musicRoot '.runtime\coc7-music'))
if(-not $musicRuntime.StartsWith($musicRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Invalid runtime path.'}
$musicEntry=Join-Path $musicRuntime 'node_modules\@neteasecloudmusicapienhanced\api\app.js'
$musicPidFile=Join-Path $musicRuntime 'process-id.txt'
if($Action -eq 'install'){
  New-Item -ItemType Directory -Path $musicRuntime -Force | Out-Null
  & npm.cmd install --prefix $musicRuntime --ignore-scripts --no-audit --no-fund '@neteasecloudmusicapienhanced/api@4.41.1'
  if($LASTEXITCODE -ne 0){throw 'Music API installation failed.'}
  Write-Output 'Installed optional NeteaseCloudMusicApiEnhanced 4.41.1 in .runtime/coc7-music.'
  return
}
$musicListener=Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if($Action -eq 'status'){
  if($musicListener){$musicListener|Select-Object LocalAddress,LocalPort,OwningProcess}else{Write-Output 'Music API is stopped.'}
  return
}
if($Action -eq 'stop'){
  if(-not $musicListener){Write-Output 'Music API is already stopped.';return}
  if(-not(Test-Path -LiteralPath $musicPidFile)){throw 'No owned process record; inspect listener manually.'}
  $musicRecordedPid=[int](Get-Content -LiteralPath $musicPidFile)
  if($musicListener.OwningProcess -ne $musicRecordedPid){throw 'Port is used by another process; refusing to stop it.'}
  $musicProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$musicRecordedPid"
  if($musicProcess.Name -ne 'node.exe' -or $musicProcess.CommandLine -notmatch '@neteasecloudmusicapienhanced[/\\]api[/\\]app\.js'){throw 'Unexpected process; refusing to stop it.'}
  Stop-Process -Id $musicRecordedPid
  Write-Output 'Music API stopped.'
  return
}
if($musicListener){
  if($musicListener.LocalAddress -ne '127.0.0.1'){throw 'Music listener must bind only to 127.0.0.1.'}
  if(-not(Test-Path -LiteralPath $musicPidFile)){throw 'Port is occupied without an owned process record; inspect it manually.'}
  $musicRecordedPid=[int](Get-Content -LiteralPath $musicPidFile)
  $musicProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$($musicListener.OwningProcess)"
  if($musicListener.OwningProcess -ne $musicRecordedPid -or $musicProcess.Name -ne 'node.exe' -or $musicProcess.CommandLine -notmatch '@neteasecloudmusicapienhanced[/\\]api[/\\]app\.js'){throw 'Port is used by another process; refusing to reuse it.'}
  Write-Output "Music API is already listening on http://127.0.0.1:$Port"
  return
}
if(-not(Test-Path -LiteralPath $musicEntry)){throw 'Run this script with install first.'}
$musicNode=(Get-Command node.exe).Source
$musicPreviousHost=$env:HOST
$musicPreviousPort=$env:PORT
$musicPreviousUnblock=$env:ENABLE_GENERAL_UNBLOCK
$musicPreviousRandomIp=$env:ENABLE_RANDOM_CN_IP
try {
  $env:HOST='127.0.0.1'
  $env:PORT=[string]$Port
  $env:ENABLE_GENERAL_UNBLOCK='false'
  $env:ENABLE_RANDOM_CN_IP='false'
  $musicProcess=Start-Process -FilePath $musicNode -ArgumentList ('"'+$musicEntry+'"') -WorkingDirectory $musicRuntime -WindowStyle Hidden -RedirectStandardOutput (Join-Path $musicRuntime 'server.log') -RedirectStandardError (Join-Path $musicRuntime 'server-error.log') -PassThru
} finally {
  if($null -eq $musicPreviousHost){Remove-Item -LiteralPath Env:HOST -ErrorAction SilentlyContinue}else{$env:HOST=$musicPreviousHost}
  if($null -eq $musicPreviousPort){Remove-Item -LiteralPath Env:PORT -ErrorAction SilentlyContinue}else{$env:PORT=$musicPreviousPort}
  if($null -eq $musicPreviousUnblock){Remove-Item -LiteralPath Env:ENABLE_GENERAL_UNBLOCK -ErrorAction SilentlyContinue}else{$env:ENABLE_GENERAL_UNBLOCK=$musicPreviousUnblock}
  if($null -eq $musicPreviousRandomIp){Remove-Item -LiteralPath Env:ENABLE_RANDOM_CN_IP -ErrorAction SilentlyContinue}else{$env:ENABLE_RANDOM_CN_IP=$musicPreviousRandomIp}
}
$musicProcess.Id | Set-Content -LiteralPath $musicPidFile
Write-Output "Started anonymous music API on http://127.0.0.1:$Port (PID $($musicProcess.Id))."
