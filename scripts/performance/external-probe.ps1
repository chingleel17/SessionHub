param([string]$Run = 'latency-baseline', [switch]$GraphicsCapture, [switch]$TryInputs)

$ErrorActionPreference = 'Stop'
if ($Run -notmatch '^[a-z][a-z0-9-]{0,30}$') { throw 'Invalid run name' }
if ($TryInputs -and !$GraphicsCapture) { throw 'UI Automation trials require a verified compositor capture' }
$root = (Resolve-Path "src-tauri/target/$Run").Path
$build = Get-Content -Raw (Join-Path $root 'build.json') | ConvertFrom-Json
$binary = Join-Path $root 'cargo/release/session-hub.exe'
if ((Get-FileHash $binary).Hash -ne $build.releaseSha256) { throw 'Expected the original Release executable' }
$sample = Join-Path $root ('external-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $sample | Out-Null
$fixture = Join-Path $sample 'fixture'
$fixtureModule = Join-Path $PSScriptRoot 'fixtures.mjs'
$source = @'
import { pathToFileURL } from 'node:url';
const { fixtures } = await import(pathToFileURL(process.argv[2]).href);
fixtures(process.argv[3], 'normal');
'@
$source | node --input-type=module - $fixtureModule $fixture
if ($LASTEXITCODE) { throw 'Failed to generate the isolated fixture' }

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class LatencyExternalWindows {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")]
    public static extern bool GetClientRect(IntPtr window, out Rect rect);
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
}
'@

$info = [Diagnostics.ProcessStartInfo]::new($binary)
$info.UseShellExecute = $false
$info.WorkingDirectory = Join-Path $root 'source'
$directories = @{
    APPDATA = 'roaming'; LOCALAPPDATA = 'local'; USERPROFILE = 'home'; HOME = 'home';
    XDG_CONFIG_HOME = 'empty'; XDG_DATA_HOME = 'empty'; WEBVIEW2_USER_DATA_FOLDER = 'wv'
    COPILOT_SESSION_MANAGER_APPDATA_OVERRIDE = 'app'
}
foreach ($key in $directories.Keys) {
    $info.EnvironmentVariables[$key] = Join-Path $fixture $directories[$key]
}
$info.EnvironmentVariables['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = '--lang=en-US'
$info.EnvironmentVariables.Remove('SESSIONHUB_LATENCY_STDIO')
$initialFocus = [LatencyExternalWindows]::GetForegroundWindow()
$evidence = [ordered]@{
    mode = 'release'; transport = 'external-stock'; focusChanged = $false;
    capture = if ($GraphicsCapture) { 'windows-graphics-capture' } else { 'print-window' }
    identifiedWindow = $false; uiaProjectButtons = 0; uiaBridgeButtons = 0;
    screenshotReturned = $false; previewColorCount = 0; interactionStarted = $false;
    trials = [Collections.Generic.List[object]]::new()
}

function Assert-SameForeground {
    if ([LatencyExternalWindows]::GetForegroundWindow() -ne $initialFocus) {
        $evidence.focusChanged = $true
        throw 'Foreground changed; stopped before any UI Automation action'
    }
}

function Get-GuardedFrame($name) {
    Assert-SameForeground
    $path = Join-Path $sample "$name.bmp"
    $output = & (Join-Path $root 'external-capture.exe') $window.ToInt64() $child.Id $initialFocus.ToInt64() $path
    Assert-SameForeground
    if ($LASTEXITCODE) { throw 'Windows Graphics Capture did not return a guarded frame' }
    [pscustomobject]@{ Path = $path; Qpc = ($output | ConvertFrom-Json).frameQpc100ns }
}

function Find-MatchingControl($rootElement, $scope, $condition, $pattern, $timeoutMs = 7000) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        Assert-SameForeground
        $candidate = $rootElement.FindAll($scope, $condition) | Where-Object {
            $_.Current.Name -match $pattern -and !$_.Current.IsOffscreen
        } | Select-Object -First 1
        if ($candidate) { return $candidate }
        Start-Sleep -Milliseconds 15
    } while ($timer.ElapsedMilliseconds -lt $timeoutMs)
}

function Invoke-ObservedTrial($name, $inputName, $readyName, $readyCondition) {
    $trial = [ordered]@{ name = $name; status = 'setup-failure'; t1 = $null; t2UiaProxy = $null; capturedFrameAfterT0 = $null }
    $evidence.trials.Add($trial)
    $inputButton = Find-MatchingControl $element $scope $condition $inputName
    if (!$inputButton) { return }
    $pattern = $null
    if (!$inputButton.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { return }
    if (Find-MatchingControl $element $scope $readyCondition $readyName 100) {
        $trial.status = 'stale-before-input'
        return
    }
    $evidence.interactionStarted = $true
    Assert-SameForeground
    $start = [Diagnostics.Stopwatch]::GetTimestamp()
    $pattern.Invoke()
    $trial.status = 'timeout'
    $target = Find-MatchingControl $element $scope $readyCondition $readyName
    if (!$target) { return }
    $trial.t2UiaProxy = ([Diagnostics.Stopwatch]::GetTimestamp() - $start) * 1000.0 / [Diagnostics.Stopwatch]::Frequency
    $frame = Get-GuardedFrame "external-$name"
    $trial.capturedFrameAfterT0 = $frame.Qpc / 10000.0 - ($start * 1000.0 / [Diagnostics.Stopwatch]::Frequency)
    $trial.status = 'needs-frame-verification'
}

$child = [Diagnostics.Process]::Start($info)
try {
    $until = [DateTime]::UtcNow.AddSeconds(22)
    $window = [IntPtr]::Zero
    do {
        Assert-SameForeground
        $child.Refresh()
        if ($child.HasExited) { throw 'Isolated original Release exited' }
        if ($child.MainWindowTitle -like 'SessionHub Latency *') { $window = $child.MainWindowHandle }
        if ($window -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 100 }
    } while ($window -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $until)
    if ($window -eq [IntPtr]::Zero) { throw 'Isolated original Release window not found' }
    $owner = [uint32]0
    [LatencyExternalWindows]::GetWindowThreadProcessId($window, [ref]$owner) | Out-Null
    if ($owner -ne $child.Id) { throw 'Window handle did not belong to the isolated process' }
    $evidence.identifiedWindow = $true

    $element = [Windows.Automation.AutomationElement]::FromHandle($window)
    $scope = [Windows.Automation.TreeScope]::Descendants
    $condition = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
    $until = [DateTime]::UtcNow.AddSeconds(8)
    do {
        Assert-SameForeground
        $buttons = $element.FindAll($scope, $condition)
        $evidence.uiaProjectButtons = @($buttons | Where-Object {
            $_.Current.Name -like '*Project-A*' -or $_.Current.Name -like '*Project-B*'
        }).Count
        $evidence.uiaBridgeButtons = @($buttons | Where-Object {
            $_.Current.Name -match 'Event Monitor|事件監視器|No bridge events received|尚未收到 Bridge 事件'
        }).Count
        if (!$evidence.uiaProjectButtons) { Start-Sleep -Milliseconds 150 }
    } while (!$evidence.uiaProjectButtons -and [DateTime]::UtcNow -lt $until)

    Assert-SameForeground
    if ($GraphicsCapture) {
        $frame = Get-GuardedFrame 'isolated-window'
        $evidence.screenshotReturned = $true
        $evidence.frameQpc100ns = $frame.Qpc
        $bitmap = [Drawing.Bitmap]::new($frame.Path)
    } else {
        $rect = [LatencyExternalWindows+Rect]::new()
        if (![LatencyExternalWindows]::GetClientRect($window, [ref]$rect)) { throw 'Client rect unavailable' }
        $bitmap = [Drawing.Bitmap]::new($rect.Right - $rect.Left, $rect.Bottom - $rect.Top)
    }
    try {
        if (!$GraphicsCapture) {
            $graphics = [Drawing.Graphics]::FromImage($bitmap)
            try {
                $dc = $graphics.GetHdc()
                try { $evidence.screenshotReturned = [LatencyExternalWindows]::PrintWindow($window, $dc, 1) }
                finally { $graphics.ReleaseHdc($dc) }
            } finally { $graphics.Dispose() }
        }
        Assert-SameForeground
        $colors = [Collections.Generic.HashSet[int]]::new()
        for ($y = 0; $y -lt $bitmap.Height; $y += 8) {
            for ($x = 0; $x -lt $bitmap.Width; $x += 8) {
                $null = $colors.Add($bitmap.GetPixel($x, $y).ToArgb())
            }
        }
        $evidence.previewColorCount = $colors.Count
        $bitmap.Save((Join-Path $sample 'isolated-client.png'), [Drawing.Imaging.ImageFormat]::Png)
    } finally { $bitmap.Dispose() }
    if ($TryInputs) {
        if ($evidence.previewColorCount -lt 16) { throw 'Capture did not show usable window content' }
        $any = [Windows.Automation.Condition]::TrueCondition
        Invoke-ObservedTrial 'project-open-A' '^Project-A( · main)?$' '^Sessions$' $condition
        Invoke-ObservedTrial 'sessions-to-specs' '^Plans & Specs$' 'fixture-change-A' $any
        Invoke-ObservedTrial 'bridge-status-empty' 'No bridge events received|尚未收到 Bridge 事件|Open Event Monitor|開啟事件監視器' 'Provider Bridge (Event Monitor|事件監視器)' $any
    }
} catch {
    $evidence.error = $_.Exception.Message
} finally {
    if (!$child.HasExited) {
        $null = $child.CloseMainWindow()
        if (!$child.WaitForExit(1500)) { $child.Kill(); $child.WaitForExit() }
    }
    $child.Dispose()
    $evidence | ConvertTo-Json | Set-Content (Join-Path $sample 'external.json')
    $evidence | ConvertTo-Json -Compress
}
