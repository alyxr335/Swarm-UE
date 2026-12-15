#requires -version 5.1
[CmdletBinding()]
param([switch]$NoBrowser, [ValidateRange(15, 300)][int]$StartupTimeoutSeconds = 120)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Distribution.Common.ps1')
$log = $null
$paths = $null
try {
    $environment = & (Join-Path $PSScriptRoot 'Check-Environment.ps1') -AsObject
    $paths = $environment.Paths
    if ($paths -and (Test-Path -LiteralPath $paths.Logs -PathType Container)) {
        $log = Join-Path $paths.Logs ('launcher-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
    }
    Write-DemoLog 'SwarmCC 独立运行版启动：原生 UE 三维副屏 + 浏览器二维主屏。' $log
    foreach ($message in $environment.Warnings) { Write-DemoLog $message $log 'WARN' }
    if (-not $environment.Ok) { throw ($environment.Errors -join [Environment]::NewLine) }
    $service = Get-DemoServiceStatus
    $process = $null
    if ($service.IsUE) {
        Write-DemoLog '检测到现有 UE_LOCAL_SIMULATION，复用当前会话；不重启、不重置场景。' $log
    } elseif ($service.Listening) {
        throw ('8765 已被其他程序占用（PID：' + ($service.OwnerIds -join ', ') + '），未启动第二个 UE，也未结束任何进程。请自行释放该端口后重试。')
    } else {
        $ueLog = Join-Path $paths.Logs ('UE-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
        $ueArguments = @('-game', '-d3d11', '-windowed', '-ResX=1280', '-ResY=800', '-ForceRes', '-nosplash',
                         '-ExecCmds="t.MaxFPS 30,t.IdleWhenNotForeground 0"', ('-abslog="' + $ueLog + '"'))
        Write-DemoLog ('启动程序：' + $paths.Exe) $log
        Write-DemoLog ('UE 日志：' + $ueLog) $log
        # UE is the interactive application requested by the operator, not a hidden helper.
        $process = Start-Process -FilePath $paths.Exe -ArgumentList $ueArguments -WorkingDirectory $paths.Runtime -PassThru
        Write-DemoLog ('已启动 UE，PID ' + $process.Id + '；等待状态接口及网页就绪。') $log
    }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $lastProgress = -10
    while (-not $service.Ready) {
        if ($watch.Elapsed.TotalSeconds -ge $StartupTimeoutSeconds) {
            throw ('等待就绪超过 ' + $StartupTimeoutSeconds + ' 秒。状态接口：' + $service.StateError + '；网页：' + $service.PageError + '。UE 如仍在启动可稍后再次运行本脚本；没有自动结束进程。')
        }
        if ($process) {
            $process.Refresh()
            if ($process.HasExited) {
                $exitHex = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$process.ExitCode), 0).ToString('X8')
                throw ('UE 已退出，退出码 0x' + $exitHex + '。请查看 logs 中的 UE 日志；若缺 VCRUNTIME/MSVCP，手动运行 Prerequisites\vc_redist.x64.exe；若缺 GameInput.dll，可手动运行 Prerequisites\GameInputRedist.msi。')
            }
        }
        if ($watch.Elapsed.TotalSeconds - $lastProgress -ge 10) {
            Write-DemoLog ('等待中：' + [int]$watch.Elapsed.TotalSeconds + ' 秒；需要 source=UE_LOCAL_SIMULATION 且首页 HTTP 200。') $log
            $lastProgress = $watch.Elapsed.TotalSeconds
        }
        Start-Sleep -Milliseconds 750
        $service = Get-DemoServiceStatus
    }
    if ($service.State.PSObject.Properties.Name -contains 'terrainReady') {
        if (-not $service.State.terrainReady) { throw ('UE 地形加载失败：' + $service.State.terrainError + '。请检查 Data 文件及 UE 日志。') }
    }
    Write-DemoLog '状态接口及网页均已就绪。将 UE 窗口放在设备上屏，二维操控网页放在下屏。' $log
    if (-not $NoBrowser) {
        try { Start-Process 'http://127.0.0.1:8765/'; Write-DemoLog '已请求默认浏览器打开 http://127.0.0.1:8765/。' $log }
        catch { Write-DemoLog ('无法自动打开默认浏览器，请手动访问 http://127.0.0.1:8765/。' + $_.Exception.Message) $log 'WARN' }
    }
    Write-DemoLog '退出时关闭 UE 窗口即可；本脚本不会结束任何现有进程。使用说明见“打开使用指南.cmd”。' $log
    exit 0
} catch {
    Write-DemoLog $_.Exception.Message $log 'ERROR'
    if ($log) { Write-Host ('详细日志：' + $log) }
    else { Write-Host '未能建立日志文件；请完整解压到可写目录，并重新运行 Check-Environment.cmd。' }
    exit 1
}
