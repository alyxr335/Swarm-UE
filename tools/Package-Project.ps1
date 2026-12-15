param(
    [string]$EngineRoot = '',
    [string]$OutputDirectory = '',
    [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$EngineRoot = & (Join-Path $PSScriptRoot 'Resolve-UEEngine.ps1') -EngineRoot $EngineRoot
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $projectRoot 'Saved\StandaloneBuild' }
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
if (-not $SkipBuild) {
    # Cook runs in UnrealEditor-Cmd and must load this project's C++ module,
    # even when the final deliverable is a standalone Game executable.
    & (Join-Path $PSScriptRoot 'Build-Project.ps1') -EngineRoot $EngineRoot -TargetName SwarmCCGimbalEditor
    & (Join-Path $PSScriptRoot 'Build-Project.ps1') -EngineRoot $EngineRoot -TargetName SwarmCCGimbal
} else {
    $requiredBuildFiles = @(
        'Binaries/Win64/UnrealEditor-SwarmCCGimbal.dll',
        'Binaries/Win64/SwarmCCGimbalEditor.target',
        'Binaries/Win64/SwarmCCGimbal.exe',
        'Binaries/Win64/SwarmCCGimbal.target'
    )
    $missingBuildFiles = @($requiredBuildFiles | Where-Object {
        -not (Test-Path -LiteralPath (Join-Path $projectRoot $_) -PathType Leaf)
    })
    if ($missingBuildFiles.Count -gt 0) {
        throw ('-SkipBuild requires previously built Editor and Game targets, including their receipts. Missing: ' + ($missingBuildFiles -join ', ') + '. Run Package-Project.ps1 without -SkipBuild first.')
    }
    Write-Host 'Skipping Editor and Game builds. The caller must ensure both targets match the current source and UE installation.'
}
$buildRoot = $projectRoot
if ($projectRoot -match '[^\x00-\x7F]') {
    $alias = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'SwarmCC-UE-Link'
    if (-not (Test-Path -LiteralPath $alias)) { throw 'Run Build-Project.ps1 first, or extract the source to a short ASCII path.' }
    $link = Get-Item -LiteralPath $alias
    if ($link.LinkType -ne 'Junction' -or $link.Target -ne $projectRoot) { throw 'Build alias points to another project. Extract this source to a short ASCII path.' }
    $buildRoot = $alias
}
$uat = Join-Path $EngineRoot 'Engine\Build\BatchFiles\RunUAT.bat'
$arguments = @('BuildCookRun', ('-project=' + (Join-Path $buildRoot 'SwarmCCGimbal.uproject')), '-noP4', '-installed', '-nocompileuat', '-nocompileeditor', '-skipbuildeditor', '-skipbuild', '-cook', '-stage', '-pak', '-archive', ('-archivedirectory=' + $OutputDirectory), '-targetplatform=Win64', '-clientconfig=Development', '-map=/Game/SwarmCC/Map', '-nodebuginfo', '-prereqs', '-utf8output', '-unattended')
& $uat @arguments
if ($LASTEXITCODE -ne 0) { throw ('UE packaging failed (exit ' + $LASTEXITCODE + '). Review the UAT log printed above.') }
Write-Host ('Standalone runtime: ' + (Join-Path $OutputDirectory 'Windows'))
Write-Host 'Keep the entire Windows folder, including Engine, Data, Web, cooked content and DLLs.'
