# 以隔離環境執行 OpenCode 2.3.2（不觸及使用者真實資料）
param([Parameter(Mandatory)][string]$Root, [Parameter(ValueFromRemainingArguments)][string[]]$Rest)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $Root 'opencode.exe'
foreach ($item in (Get-ChildItem Env:OPENCODE_*)) { [Environment]::SetEnvironmentVariable($item.Name, $null, 'Process') }
foreach ($name in 'HOME','USERPROFILE','APPDATA','LOCALAPPDATA','XDG_DATA_HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME','XDG_STATE_HOME','XDG_RUNTIME_DIR','OPENCODE_TEST_HOME','OPENCODE_CONFIG_DIR') {
  $path = Join-Path $Root $name
  [void][IO.Directory]::CreateDirectory($path)
  [Environment]::SetEnvironmentVariable($name, $path, 'Process')
}
$env:OPENCODE_DISABLE_AUTOUPDATE = '1'
$env:OPENCODE_DISABLE_EXTERNAL_SKILLS = '1'
$env:OPENCODE_DISABLE_DEFAULT_PLUGINS = '1'
$env:OPENCODE_PURE = '1'
$env:OPENCODE_CONFIG_CONTENT = '{"update":"disable","share":"disabled","enabled_providers":["smoketest"],"model":"smoketest/probe","small_model":"smoketest/probe","provider":{"smoketest":{"npm":"@ai-sdk/openai-compatible","name":"Local fixture","options":{"baseURL":"http://127.0.0.1:47653/v1","apiKey":"local-test-only","includeUsage":true},"models":{"probe":{"name":"Probe","reasoning":true,"tool_call":true,"cost":{"input":1,"output":2},"limit":{"context":32768,"output":4096}}}}}}'
$project = Join-Path $Root 'project'
Set-Location -LiteralPath $project
# Set-Location 不會改變子行程繼承的工作目錄，需同步設定 .NET 目前目錄
[Environment]::CurrentDirectory = $project
# OpenCode run 會讀取繼承的 PWD 決定專案目錄
$env:PWD = $project
& $exe @Rest
exit $LASTEXITCODE
