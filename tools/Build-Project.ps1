param([string]$EngineRoot = '', [ValidateSet('SwarmCCGimbalEditor','SwarmCCGimbal')][string]$TargetName = 'SwarmCCGimbalEditor')
$ErrorActionPreference = 'Stop'
$EngineRoot = & (Join-Path $PSScriptRoot 'Resolve-UEEngine.ps1') -EngineRoot $EngineRoot
$projectRoot = Split-Path -Parent $PSScriptRoot
$buildRoot = $projectRoot
# MSVC response files in this UE installation misread non-ASCII PCH paths.
if ($projectRoot -match '[^\x00-\x7F]') {
    $buildRoot = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'SwarmCC-UE-Link'
    if (Test-Path -LiteralPath $buildRoot) {
        $existingAlias = Get-Item -LiteralPath $buildRoot
        if ($existingAlias.LinkType -ne 'Junction' -or $existingAlias.Target -ne $projectRoot) {
            throw "英文编译目录已被其他文件占用：$buildRoot"
        }
    } else {
        New-Item -ItemType Junction -Path $buildRoot -Target $projectRoot | Out-Null
    }
}
$dotnet = Join-Path $EngineRoot 'Engine/Binaries/ThirdParty/DotNet/10.0/win-x64/dotnet.exe'
$ubt = Join-Path $EngineRoot 'Engine/Binaries/DotNET/UnrealBuildTool/UnrealBuildTool.dll'
$project = Join-Path $buildRoot 'SwarmCCGimbal.uproject'
if (-not (Test-Path -LiteralPath $dotnet)) { throw '未找到 UE 5.8，使用 -EngineRoot 指定安装目录。' }
& $dotnet $ubt $TargetName Win64 Development "-Project=$project" -WaitMutex -NoHotReloadFromIDE -MaxParallelActions=1 -NoUBA -NoUBTMakefiles "-Log=$buildRoot/build.log"
if ($LASTEXITCODE -ne 0) { throw "UE 编译失败，查看 $projectRoot/build.log" }
