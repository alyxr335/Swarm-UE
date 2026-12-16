#requires -version 5.1
param([switch]$NoBrowser, [string]$EngineRoot = '')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'distribution\Distribution.Common.ps1')
$root = Split-Path -Parent $PSScriptRoot
$aliasPath = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'SwarmCC-UE-Link'
$link = Get-Item -LiteralPath $aliasPath -ErrorAction SilentlyContinue
if ($link.LinkType -ne 'Junction' -or @($link.Target)[0] -ne $root) {
    throw "本机英文目录未指向当前开发工程。请检查 $aliasPath 和 $root。"
}
$engine = & (Join-Path $PSScriptRoot 'Resolve-UEEngine.ps1') -EngineRoot $EngineRoot
$exe = Join-Path $engine 'Engine\Binaries\Win64\UnrealEditor.exe'
$project = Join-Path $aliasPath 'SwarmCCGimbal.uproject'
$module = Get-Item -LiteralPath (Join-Path $aliasPath 'Binaries\Win64\UnrealEditor-SwarmCCGimbal.dll') -ErrorAction SilentlyContinue
if (!$module -or (Get-ChildItem "$aliasPath\Source\SwarmCCGimbal\*" -Include *.cpp,*.h | Where-Object LastWriteTimeUtc -gt $module.LastWriteTimeUtc)) {
    throw '开发模块缺失或早于源码，请先运行 tools\Build-Project.ps1 完成编辑器编译。'
}

$projectPattern = '(?:^|[\s"])(' + [regex]::Escape($project) + '|' + [regex]::Escape((Join-Path $root 'SwarmCCGimbal.uproject')) + ')(?=[\s"]|$)'
$instances = @(Get-CimInstance Win32_Process -Filter "Name='UnrealEditor.exe'" | Where-Object {
    $_.ExecutablePath -eq $exe -and $_.CommandLine -and $_.CommandLine.Replace('/', '\') -match $projectPattern
})
$games = @($instances | Where-Object { $_.CommandLine -match '\s-game\b' -and $_.CommandLine -notmatch '\s-(RenderOffscreen|NullRHI|server)\b' })
# The listener can appear after the HTTP probe but before Windows resolves its PID.
# Retry only this transient state. Never accept an unverified owner.
function Get-ResolvedDemoService {
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
        $probe = Get-DemoServiceStatus
        if (!$probe.Listening -or ($null -ne $probe.OwnerIds -and @($probe.OwnerIds).Count -gt 0)) { return $probe }
        Start-Sleep -Milliseconds 400
    }
    throw '本机 8765 已响应，但无法核对所属进程。未启动其他实例，请稍后重试。'
}
$service = Get-ResolvedDemoService
$owner = if ($service.Listening) { @($service.OwnerIds)[0] } else { $null }
if ($service.Listening -and $owner -notin $games.ProcessId -and $owner -in $instances.ProcessId) {
    throw '编辑器内的仿真正在占用 8765。请先停止编辑器里的播放，再启动独立三维副屏。'
}
if ($games.Count -gt 1 -or ($service.Listening -and ($games.Count -ne 1 -or $owner -ne $games[0].ProcessId))) {
    throw "端口 8765 或当前进程不属于唯一的本工程独立副屏。请检查占用进程 $($service.OwnerIds)，本次没有关闭任何程序。"
}
if ($games.Count) {
    $ue = Get-Process -Id $games[0].ProcessId
    if ($ue.StartTime.ToUniversalTime() -lt $module.LastWriteTimeUtc) { throw '已有副屏早于最新模块，请先关闭旧副屏。' }
    Write-Host "正在检查已有独立副屏，PID $($ue.Id)"
} else {
    $log = Join-Path $aliasPath ('Saved\Logs\SwarmCC-Dual-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
    $arguments = @('"' + $project + '" /Game/SwarmCC/Map -game -windowed -ResX=1280 -ResY=800 -ForceRes -d3d11 -WinX=32 -WinY=32 -nosplash -NoP4 -ExecCmds="t.MaxFPS 30,t.IdleWhenNotForeground 0" -abslog="' + $log + '"')
    $ue = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $aliasPath -WindowStyle Normal -PassThru
    Write-Host "正在打开独立三维副屏，PID $($ue.Id)。日志 $log"
}
$timer = [Diagnostics.Stopwatch]::StartNew()
while ($true) {
    $ue.Refresh()
    if ($ue.HasExited) { throw '独立副屏已退出。请检查 Saved\Logs 中的 UE 日志。' }
    if ($service.Listening -and (@($service.OwnerIds).Count -ne 1 -or $service.OwnerIds[0] -ne $ue.Id)) {
        throw '当前 8765 服务与副屏进程不匹配，未打开网页。'
    }
    if ($service.Ready -and $service.State.terrainReady -and $ue.MainWindowHandle -ne 0) { break }
    if ($timer.Elapsed.TotalSeconds -gt 180) { throw '等待独立窗口或本机服务就绪超时，请检查 Saved\Logs。未结束运行中的进程。' }
    Start-Sleep -Milliseconds 750
    $service = Get-ResolvedDemoService
}
Write-Host "三维副屏已就绪，PID $($ue.Id)。二维主屏 http://127.0.0.1:8765/"
if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:8765/' }
