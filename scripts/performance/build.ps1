param([string]$Run = 'latency-baseline')

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($Run -notmatch '^[a-z][a-z0-9-]{0,30}$') { throw 'Invalid run name' }
$repo = (Get-Location).Path
if (-not (Test-Path 'src-tauri/tauri.conf.json')) { throw 'Run from the repository root' }
$root = Join-Path $repo "src-tauri/target/$Run"
if (Test-Path $root) { throw "Run directory already exists: $Run" }
$source = Join-Path $root 'source'
New-Item -ItemType Directory -Path $source | Out-Null

$files = git -c core.quotepath=false ls-files --cached --others --exclude-standard
$entries = foreach ($file in ($files | Sort-Object -Unique)) {
    if ($file.StartsWith('openspec/changes/measure-interaction-latency/') -or
        $file.StartsWith('scripts/performance/')) { continue }
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { continue }
    $dest = Join-Path $source $file
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
    Copy-Item -LiteralPath $file -Destination $dest
    $hash = (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash
    "$hash  $file"
}
$entries | Set-Content (Join-Path $root 'source-manifest.txt') -Encoding utf8
$manifest = (Get-FileHash (Join-Path $root 'source-manifest.txt')).Hash
$suffix = [guid]::NewGuid().ToString('N').Substring(0, 12)
$identity = "com.ching.sessionhub.latency$suffix"
$build = [ordered]@{
    head = (git rev-parse HEAD)
    branch = (git branch --show-current)
    manifestSha256 = $manifest
    startedUtc = [DateTime]::UtcNow.ToString('o')
    identifier = $identity
}
$metadata = Join-Path $root 'build.json'
$build | ConvertTo-Json | Set-Content $metadata
@{
    identifier = $identity
    productName = "SessionHub Latency $suffix"
    app = @{ windows = @(@{ label = 'main'; title = "SessionHub Latency $suffix"; width = 1280; height = 600; minWidth = 1067; minHeight = 600; dragDropEnabled = $false; focus = $false }) }
} | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $source 'latency.conf.json')
@'
import baseConfig from "./vite.config";

export default async () => ({
  ...await baseConfig(),
  cacheDir: "./.latency-vite-cache",
});
'@ | Set-Content (Join-Path $source 'latency-vite.config.ts')

# Reuse installed dependencies, while keeping Vite caches and build outputs in the snapshot.
New-Item -ItemType Junction -Path (Join-Path $source 'node_modules') -Target (Join-Path $repo 'node_modules') | Out-Null
$env:CARGO_TARGET_DIR = Join-Path $root 'cargo'
Set-Location $source
bun run tauri build --no-bundle --config latency.conf.json
$binary = Join-Path $env:CARGO_TARGET_DIR 'release/session-hub.exe'
$build.releaseSha256 = (Get-FileHash $binary).Hash
$build.releaseFinishedUtc = [DateTime]::UtcNow.ToString('o')
$build | ConvertTo-Json | Set-Content $metadata
