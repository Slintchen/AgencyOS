param([Parameter(Mandatory)][string]$PackagePath)
$ErrorActionPreference='Stop'
$root=[System.IO.Path]::GetFullPath($PackagePath)
$expected=@('AgencyOS.exe','app','docs','licenses')
$actual=@(Get-ChildItem -LiteralPath $root | ForEach-Object {$_.Name})
if(@(Compare-Object $expected $actual).Count){throw 'Portable root must contain only AgencyOS.exe, app, docs and licenses.'}
foreach($relative in @('AgencyOS.exe','app/AgencyOS.exe','app/AgencyOS.dll','app/AgencyOS.pri','app/Themes/Tokens.xbf','app/coreclr.dll','app/hostfxr.dll','app/Microsoft.UI.Xaml.dll','app/zh-CN/Microsoft.ui.xaml.dll.mui','app/en-us/Microsoft.ui.xaml.dll.mui','app/AgencyOS.Launcher.dll','app/AgencyOS.Launcher.deps.json','app/AgencyOS.Launcher.runtimeconfig.json','docs/README.md','docs/README.zh-CN.md','licenses/LICENSE','licenses/SOFTWARE_LICENSE.md')){
  if(!(Test-Path -LiteralPath (Join-Path $root $relative) -PathType Leaf)){throw "Missing portable component: $relative"}
}
$privateFiles=@(Get-ChildItem -LiteralPath $root -Recurse -Force | Where-Object {$_.Name -eq 'dev-profile' -or $_.Name -match '\.(credential|recovery|sqlite|db)$' -or $_.Name -eq 'settings.json'})
if($privateFiles.Count){throw 'Local user data must not enter the portable package.'}
$client=Get-Content -LiteralPath (Join-Path $root 'app/AgencyOS.runtimeconfig.json') -Raw | ConvertFrom-Json
$launcher=Get-Content -LiteralPath (Join-Path $root 'app/AgencyOS.Launcher.runtimeconfig.json') -Raw | ConvertFrom-Json
$clientRuntime=@($client.runtimeOptions.includedFrameworks | Where-Object {$_.name -eq 'Microsoft.NETCore.App'})
$launcherRuntime=@($launcher.runtimeOptions.includedFrameworks | Where-Object {$_.name -eq 'Microsoft.NETCore.App'})
if($clientRuntime.Count -ne 1 -or $launcherRuntime.Count -ne 1 -or $clientRuntime[0].version -ne $launcherRuntime[0].version){throw 'Launcher and app must use the same bundled .NET runtime.'}
Write-Output 'PASS portable layout, WinUI resources, bundled runtime and excluded user data.'
