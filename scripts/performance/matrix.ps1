param(
    [string]$Run = 'latency-baseline',
    [ValidateSet('release', 'dev')][string]$Mode = 'release',
    [ValidateSet('normal', 'large')][string]$Size = 'normal',
    [ValidateSet('warm', 'cold', 'smoke')][string]$Phase = 'warm',
    [string[]]$Suites = @('project', 'subpages', 'bridge')
)

$ErrorActionPreference = 'Stop'
foreach ($suite in $Suites) {
    node "$PSScriptRoot/run.mjs" $Run $Mode $Size $suite $Phase
    if ($LASTEXITCODE -ne 0) { Write-Warning "$Mode/$Size/$suite/$Phase exited $LASTEXITCODE" }
}
