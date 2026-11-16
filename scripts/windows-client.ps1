param([ValidateSet('build','test','run','publish')][string]$Action='build')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$localSdk=Join-Path $projectRoot '.tools/dotnet/dotnet.exe'
$dotnet=if(Test-Path -LiteralPath $localSdk){$localSdk}else{(Get-Command dotnet -ErrorAction Stop).Source}
$appProject=Join-Path $projectRoot 'apps/windows/src/TriangleAgency.Client.App'
$launcherProject=Join-Path $projectRoot 'apps/windows/src/TriangleAgency.Client.Launcher'
$tests=Join-Path $projectRoot 'apps/windows/tests/TriangleAgency.Client.Tests'
Push-Location (Join-Path $projectRoot 'apps/windows')
try {
  if($Action -eq 'test'){& $dotnet run --project $tests --no-launch-profile; if($LASTEXITCODE){exit $LASTEXITCODE}; exit 0}
  if($Action -eq 'publish'){
    $distribution=[System.IO.Path]::GetFullPath((Join-Path $projectRoot 'dist/windows'))
    $output=Join-Path $distribution 'AgencyOS'
    if(Get-Process AgencyOS -ErrorAction SilentlyContinue | Where-Object {$_.Path -in @((Join-Path $output 'AgencyOS.exe'),(Join-Path $output 'app/AgencyOS.exe'))}){throw 'Please close the portable AgencyOS client before packaging.'}
    # All destructive operations stay within generated distribution directories; never touch a client profile.
    function Assert-GeneratedPath([string]$path) {
      $absolute=[System.IO.Path]::GetFullPath($path)
      if(!$absolute.StartsWith($distribution+[System.IO.Path]::DirectorySeparatorChar,[System.StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $absolute) -and (Get-Item -LiteralPath $absolute).Attributes.HasFlag([System.IO.FileAttributes]::ReparsePoint)){throw 'Unexpected generated distribution path.'}
    }
    $buildRoot=Join-Path $distribution ('.AgencyOS-build-'+[guid]::NewGuid().ToString('N'))
    $stage=Join-Path $buildRoot 'AgencyOS'
    $payload=Join-Path $stage 'app'
    $launcherBuild=Join-Path $buildRoot 'launcher'
    $backup=Join-Path $distribution ('.AgencyOS-previous-'+[guid]::NewGuid().ToString('N'))
    foreach($path in @($output,$buildRoot,$stage,$payload,$launcherBuild,$backup)){Assert-GeneratedPath $path}
    New-Item -ItemType Directory -Path $payload,(Join-Path $stage 'docs'),(Join-Path $stage 'licenses') -Force | Out-Null
    try {
      & $dotnet publish $appProject -c Release -p:Platform=x64 --self-contained true -o $payload
      if($LASTEXITCODE){throw 'WinUI publish failed.'}
      & $dotnet publish $launcherProject -c Release --self-contained true -o $launcherBuild
      if($LASTEXITCODE){throw 'Launcher publish failed.'}
      foreach($name in @('AgencyOS.Launcher.dll','AgencyOS.Launcher.deps.json','AgencyOS.Launcher.runtimeconfig.json')){Copy-Item -LiteralPath (Join-Path $launcherBuild $name) -Destination $payload}
      & $dotnet msbuild (Join-Path $launcherProject 'TriangleAgency.Client.Launcher.csproj') -target:CreatePortableEntryPoint -p:Configuration=Release "-p:PortableRoot=$stage"
      if($LASTEXITCODE){throw 'Portable entry point generation failed.'}
      Copy-Item -LiteralPath (Join-Path $projectRoot 'LICENSE'),(Join-Path $projectRoot 'SOFTWARE_LICENSE.md') -Destination (Join-Path $stage 'licenses')
      foreach($language in @('README.md','README.zh-CN.md')) {
        $guide=Get-Content -LiteralPath (Join-Path $projectRoot "apps/windows/$language") -Raw
        $guide=$guide.Replace('../../../docs/','https://github.com/Slintchen/triangle-agency-platform/blob/main/docs/').Replace('../../../plans/','https://github.com/Slintchen/triangle-agency-platform/blob/main/plans/')
        Set-Content -LiteralPath (Join-Path $stage "docs/$language") -Value $guide -Encoding utf8
      }
      & (Join-Path $PSScriptRoot 'test-windows-package.ps1') -PackagePath $stage
      $clientVersion=(Select-Xml -LiteralPath (Join-Path $appProject 'TriangleAgency.Client.App.csproj') -XPath '//Version').Node.InnerText
      $launcherVersion=(Select-Xml -LiteralPath (Join-Path $launcherProject 'TriangleAgency.Client.Launcher.csproj') -XPath '//Version').Node.InnerText
      if($clientVersion -ne $launcherVersion){throw 'Launcher and client versions differ.'}
      $stagedArchive=Join-Path $buildRoot "AgencyOS-$clientVersion-win-x64-preview.zip"
      Compress-Archive -LiteralPath $stage -DestinationPath $stagedArchive
      if(Test-Path -LiteralPath $output){Assert-GeneratedPath $output; Move-Item -LiteralPath $output -Destination $backup}
      try { Move-Item -LiteralPath $stage -Destination $output }
      catch { if(Test-Path -LiteralPath $backup){Move-Item -LiteralPath $backup -Destination $output}; throw }
      $archivePath=Join-Path $distribution (Split-Path $stagedArchive -Leaf)
      Move-Item -LiteralPath $stagedArchive -Destination $archivePath -Force
      if(Test-Path -LiteralPath $backup){Assert-GeneratedPath $backup; Remove-Item -LiteralPath $backup -Recurse -Force}
      Write-Output "Portable client: $output/AgencyOS.exe"
      Write-Output "Portable ZIP: $archivePath"
    }finally{if(Test-Path -LiteralPath $buildRoot){Assert-GeneratedPath $buildRoot; Remove-Item -LiteralPath $buildRoot -Recurse -Force}}
  }else{
    & $dotnet build $appProject -c Debug -p:Platform=x64
    if($LASTEXITCODE){exit $LASTEXITCODE}
    if($Action -eq 'run'){& (Join-Path $appProject 'bin/x64/Debug/net10.0-windows10.0.22621.0/win-x64/AgencyOS.exe')}
  }
}finally{Pop-Location}
