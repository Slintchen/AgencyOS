param([ValidateSet('build','test','run','publish')][string]$Action='build')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$localSdk=Join-Path $projectRoot '.tools/dotnet/dotnet.exe'
$dotnet=if(Test-Path -LiteralPath $localSdk){$localSdk}else{(Get-Command dotnet -ErrorAction Stop).Source}
$appProject=Join-Path $projectRoot 'apps/windows/src/TriangleAgency.Client.App'
$tests=Join-Path $projectRoot 'apps/windows/tests/TriangleAgency.Client.Tests'
Push-Location (Join-Path $projectRoot 'apps/windows')
try {
  if($Action -eq 'test'){& $dotnet run --project $tests --no-launch-profile; if($LASTEXITCODE){exit $LASTEXITCODE}; exit 0}
  if($Action -eq 'publish'){
    $output=Join-Path $projectRoot 'dist/windows/AgencyOS'
    if(Get-Process AgencyOS -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq (Join-Path $output 'AgencyOS.exe')}){throw 'Please close the portable AgencyOS client before packaging.'}
    & $dotnet publish $appProject -c Release -p:Platform=x64 --self-contained true -o $output
    if($LASTEXITCODE){exit $LASTEXITCODE}
    if(!(Test-Path -LiteralPath (Join-Path $output 'AgencyOS.pri')) -or !(Test-Path -LiteralPath (Join-Path $output 'Themes/Tokens.xbf'))){throw 'Published WinUI resources are incomplete.'}
    Copy-Item -LiteralPath (Join-Path $projectRoot 'LICENSE'),(Join-Path $projectRoot 'SOFTWARE_LICENSE.md') -Destination $output
    foreach($language in @('README.md','README.zh-CN.md')) {
      $guide=Get-Content -LiteralPath (Join-Path $projectRoot "apps/windows/$language") -Raw
      $guide=$guide.Replace('../../../docs/','https://github.com/Slintchen/triangle-agency-platform/blob/main/docs/').Replace('../../../plans/','https://github.com/Slintchen/triangle-agency-platform/blob/main/plans/')
      Set-Content -LiteralPath (Join-Path $output $language) -Value $guide -Encoding utf8
    }
    Write-Output "Portable client: $output/AgencyOS.exe"
    $clientVersion=(Select-Xml -LiteralPath (Join-Path $appProject 'TriangleAgency.Client.App.csproj') -XPath '//Version').Node.InnerText
    $archivePath=Join-Path $projectRoot "dist/windows/AgencyOS-$clientVersion-win-x64-preview.zip"
    Compress-Archive -LiteralPath $output -DestinationPath $archivePath -Force
    Write-Output "Portable ZIP: $archivePath"
  }else{
    & $dotnet build $appProject -c Debug -p:Platform=x64
    if($LASTEXITCODE){exit $LASTEXITCODE}
    if($Action -eq 'run'){& (Join-Path $appProject 'bin/x64/Debug/net10.0-windows10.0.22621.0/win-x64/AgencyOS.exe')}
  }
}finally{Pop-Location}
