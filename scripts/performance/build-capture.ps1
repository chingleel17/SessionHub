param([string]$Run = 'latency-baseline')

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($Run -notmatch '^[a-z][a-z0-9-]{0,30}$') { throw 'Invalid run name' }
$root = (Resolve-Path "src-tauri/target/$Run").Path
$locator = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$installation = & $locator -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$installation) { throw 'MSVC x64 build tools not available' }
$compiler = Join-Path $installation 'VC/Auxiliary/Build/vcvars64.bat'
$source = Join-Path $PSScriptRoot 'capture-window.cpp'
$output = Join-Path $root 'external-capture.exe'
$object = Join-Path $root 'external-capture.obj'
$command = "call `"$compiler`" && cl /nologo /std:c++20 /EHsc `"$source`" /Fe`"$output`" /Fo`"$object`" d3d11.lib windowsapp.lib user32.lib"
cmd.exe /d /c $command
