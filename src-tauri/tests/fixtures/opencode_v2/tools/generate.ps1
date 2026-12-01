# 以 OpenCode 2.3.2 與本機 mock provider 產生 V2 fixture（需先啟動 mock_provider.py）
param([Parameter(Mandatory)][string]$Root, [Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
$oc = Join-Path $PSScriptRoot 'run_isolated.ps1'
[void][IO.Directory]::CreateDirectory((Join-Path $Root 'project'))
Copy-Item $Exe (Join-Path $Root 'opencode.exe') -Force
Set-Content -Path (Join-Path $Root 'project\FIXTURE_TOOL_INPUT.txt') -Value 'FIXTURE_TOOL_OUTPUT_LINE'
& $oc -Root $Root run --standalone --title 'Fixture text' 'FIXTURE_TEXT_PROMPT hello'
& $oc -Root $Root run --standalone --auto --title 'Fixture tool' 'FIXTURE_TOOL_PROMPT read the file'
& $oc -Root $Root run --standalone --archived --title 'Fixture archived' 'FIXTURE_ARCHIVED_PROMPT'
& $oc -Root $Root api --standalone --data '{}' POST /api/session
$exports = Join-Path $Root 'exports'
[void][IO.Directory]::CreateDirectory($exports)
$db = Join-Path $Root 'XDG_DATA_HOME\opencode\opencode.db'
$ids = python -I -c "import sqlite3,sys; c=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True); print('\n'.join(r[0] for r in c.execute('select id from session_v2')))" $db
foreach ($id in $ids) {
  & $oc -Root $Root session export --standalone $id | Out-File -Encoding utf8 (Join-Path $exports "$id.json")
}
