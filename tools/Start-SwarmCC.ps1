param(
    [string]$EngineRoot = '',
    [switch]$Editor,
    [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'
$EngineRoot = & (Join-Path $PSScriptRoot 'Resolve-UEEngine.ps1') -EngineRoot $EngineRoot
$projectRoot = Split-Path -Parent $PSScriptRoot
$editorExe = Join-Path $EngineRoot 'Engine/Binaries/Win64/UnrealEditor.exe'
$projectFile = Join-Path $projectRoot 'SwarmCCGimbal.uproject'
if (-not (Test-Path -LiteralPath $editorExe)) { throw '未找到 UE 5.8，使用 -EngineRoot 指定安装目录。' }
if (-not $Editor) {
    $existingService = $null
    try { $existingService = Invoke-RestMethod 'http://127.0.0.1:8765/api/state' -TimeoutSec 2 } catch { }
    if ($existingService.source -eq 'UE_LOCAL_SIMULATION') {
        Write-Host 'SwarmCC UE 已在运行，使用当前场景。'
        if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:8765/' }
        return
    }
}
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'Binaries/Win64/UnrealEditor-SwarmCCGimbal.dll'))) {
    & (Join-Path $PSScriptRoot 'Build-Project.ps1') -EngineRoot $EngineRoot
}
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'Content/SwarmCC/Map.umap'))) {
    $cmdEditor=Join-Path $EngineRoot 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe'
    & $cmdEditor $projectFile '-run=pythonscript' "-script=$PSScriptRoot/bootstrap_assets.py" -unattended -nop4 -NullRHI -nosplash "-abslog=$projectRoot/bootstrap.log"
    if ($LASTEXITCODE -ne 0) { throw "地形资源初始化失败，查看 $projectRoot/bootstrap.log" }
}
$ueArguments = '"' + $projectFile + '" /Game/SwarmCC/Map -d3d11 -nosplash -ExecCmds="t.MaxFPS 30" -abslog="' + (Join-Path $projectRoot 'runtime.log') + '"'
if (-not $Editor) { $ueArguments += ' -game -windowed -ResX=1280 -ResY=800' }
# This is the interactive UE application explicitly started by the operator.
$ueProcess = Start-Process -FilePath $editorExe -ArgumentList $ueArguments -WorkingDirectory $projectRoot -PassThru
$ueProcess.Id | Set-Content -LiteralPath (Join-Path $projectRoot 'runtime.pid') -Encoding ascii
Write-Host 'UE 正在启动。将 UE 原生窗口放在物理上屏；下屏操作 http://127.0.0.1:8765/'
Write-Host '网页 /?screen=upper 仅为低帧率辅助监看。原生窗口可直接拖动云台、滚轮调视场角，WASD/QE 控制当前单机。'
if ($Editor) { Write-Host '编辑器模式：打开后点击运行，接口才会启动。' }
if (-not $NoBrowser -and -not $Editor) { Start-Process 'http://127.0.0.1:8765/' }
