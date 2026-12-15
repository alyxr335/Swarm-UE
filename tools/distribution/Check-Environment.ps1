#requires -version 5.1
[CmdletBinding()]
param([switch]$AsObject, [string]$PackageDirectory = $PSScriptRoot)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Distribution.Common.ps1')
$result = Get-DemoEnvironment -StartDirectory $PackageDirectory
if ($AsObject) { return $result }
$log = $null
if ($result.Paths -and (Test-Path -LiteralPath $result.Paths.Logs -PathType Container)) {
    $log = Join-Path $result.Paths.Logs ('environment-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
}
Write-DemoLog 'SwarmCC Windows 独立运行版：环境检查（不启动 UE、不安装依赖）' $log
if ($result.Paths) {
    Write-DemoLog ('包目录：' + $result.Paths.Root) $log
    Write-DemoLog ('选用程序：' + $result.Paths.Exe) $log
}
foreach ($message in $result.Warnings) { Write-DemoLog $message $log 'WARN' }
foreach ($message in $result.Errors) { Write-DemoLog $message $log 'ERROR' }
if ($result.Ok) {
    $service = Get-DemoServiceStatus
    if ($service.Ready) { Write-DemoLog '8765 已运行 UE_LOCAL_SIMULATION 且网页返回 HTTP 200；启动器将复用当前会话。' $log }
    elseif ($service.IsUE) { Write-DemoLog '8765 是 UE 本地仿真，但网页尚未返回 HTTP 200。请检查 Web 文件与 UE 日志。' $log 'WARN' }
    elseif ($service.Listening) { Write-DemoLog ('8765 被其他服务占用，启动器不会结束该进程。PID：' + ($service.OwnerIds -join ', ')) $log 'WARN' }
    else { Write-DemoLog '8765 端口当前可用。' $log }
    Write-DemoLog '基础文件与写入权限检查通过。实际 D3D11 图形驱动及性能需启动后确认；本机不需要安装 UE、Python 或 Node。' $log
    if ($log) { Write-Host ('检查日志：' + $log) }
    exit 0
}
if ($log) { Write-Host ('检查日志：' + $log) }
exit 1
