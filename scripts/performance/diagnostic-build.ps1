param([string]$Run = 'latency-baseline')

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($Run -notmatch '^[a-z][a-z0-9-]{0,30}$') { throw 'Invalid run name' }
$root = (Resolve-Path "src-tauri/target/$Run").Path
$source = Join-Path $root 'source'
$diagnostic = Join-Path $root 'diagnostic-source'
if (Test-Path $diagnostic) { throw 'Diagnostic source already exists' }
New-Item -ItemType Directory -Path $diagnostic | Out-Null
Get-ChildItem $source -Force | Where-Object Name -NotIn 'node_modules', 'src-tauri' |
    Copy-Item -Destination $diagnostic -Recurse
$crate = Join-Path $diagnostic 'src-tauri'
New-Item -ItemType Directory -Path $crate | Out-Null
Get-ChildItem (Join-Path $source 'src-tauri') -Force | Where-Object Name -NE 'target' |
    Copy-Item -Destination $crate -Recurse
New-Item -ItemType Junction -Path (Join-Path $diagnostic 'node_modules') -Target (Join-Path (Get-Location).Path 'node_modules') | Out-Null
$metadata = Join-Path $root 'build.json'
$build = Get-Content -Raw $metadata | ConvertFrom-Json -AsHashtable
$env:CARGO_TARGET_DIR = Join-Path $root 'cargo'
Copy-Item "$PSScriptRoot/native-probe.rs" (Join-Path $crate 'src/native_latency_probe.rs')
$lib = Join-Path $crate 'src/lib.rs'
$code = Get-Content -Raw $lib
$setup = '.setup(|app| {'
if ($code.Split($setup, [StringSplitOptions]::None).Count -ne 2) { throw 'Unexpected setup structure' }
$code.Replace($setup, "$setup`n            native_latency_probe::start(app);") +
    "`nmod native_latency_probe;`n" | Set-Content $lib -NoNewline
$manifest = Join-Path $crate 'Cargo.toml'
cargo add --offline --manifest-path $manifest 'webview2-com@=0.39.1' 'windows-core@=0.62.2'
$cfg = Get-Content -Raw (Join-Path $diagnostic 'latency.conf.json') | ConvertFrom-Json -AsHashtable
$cfg.build = @{ beforeBuildCommand = $null }
$cfg | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $diagnostic 'latency-diagnostic.conf.json')
Set-Location $diagnostic
$release = Join-Path $env:CARGO_TARGET_DIR 'release/session-hub.exe'
$dev = Join-Path $env:CARGO_TARGET_DIR 'debug/session-hub.exe'
Copy-Item $release (Join-Path $root 'baseline-release.exe')
Copy-Item $dev (Join-Path $root 'baseline-dev.exe')
try {
    bun run tauri build --no-bundle --config latency-diagnostic.conf.json
    Copy-Item $release (Join-Path $root 'diagnostic-release.exe')
    $build.diagnosticReleaseSha256 = (Get-FileHash (Join-Path $root 'diagnostic-release.exe')).Hash
    $build | ConvertTo-Json | Set-Content $metadata
    $cfg.build = @{ devUrl = 'http://127.0.0.1:19423'; beforeDevCommand = $null }
    $env:TAURI_CONFIG = $cfg | ConvertTo-Json -Depth 8 -Compress
    cargo build --locked --manifest-path $manifest
    Copy-Item $dev (Join-Path $root 'diagnostic-dev.exe')
    $build.diagnosticDevSha256 = (Get-FileHash (Join-Path $root 'diagnostic-dev.exe')).Hash
    $build | ConvertTo-Json | Set-Content $metadata
} finally {
    Copy-Item (Join-Path $root 'baseline-release.exe') $release -Force
    Copy-Item (Join-Path $root 'baseline-dev.exe') $dev -Force
}
