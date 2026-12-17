param([string]$Run = 'latency-baseline')

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($Run -notmatch '^[a-z][a-z0-9-]{0,30}$') { throw 'Invalid run name' }
$root = (Resolve-Path "src-tauri/target/$Run").Path
$source = Join-Path $root 'source'
$metadata = Join-Path $root 'build.json'
$build = Get-Content -Raw $metadata | ConvertFrom-Json -AsHashtable
$override = Get-Content -Raw (Join-Path $source 'latency.conf.json') | ConvertFrom-Json -AsHashtable
$override.build = @{ devUrl = 'http://127.0.0.1:19423'; beforeDevCommand = $null }
$env:TAURI_CONFIG = $override | ConvertTo-Json -Depth 8 -Compress
$env:CARGO_TARGET_DIR = Join-Path $root 'cargo'
$build.devStartedUtc = [DateTime]::UtcNow.ToString('o')
cargo build --locked --manifest-path (Join-Path $source 'src-tauri/Cargo.toml')
$build.devSha256 = (Get-FileHash (Join-Path $env:CARGO_TARGET_DIR 'debug/session-hub.exe')).Hash
$build.devFinishedUtc = [DateTime]::UtcNow.ToString('o')
$build | ConvertTo-Json | Set-Content $metadata
