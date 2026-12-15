param([string]$EngineRoot = '')
$ErrorActionPreference = 'Stop'
$candidates = @()
if ($EngineRoot) { $candidates += $EngineRoot }
if ($env:SWARMCC_UE_ROOT) { $candidates += $env:SWARMCC_UE_ROOT }
foreach ($key in @('HKLM:\SOFTWARE\EpicGames\Unreal Engine\5.8', 'HKLM:\SOFTWARE\WOW6432Node\EpicGames\Unreal Engine\5.8')) {
    try { $candidates += (Get-ItemProperty -LiteralPath $key -ErrorAction Stop).InstalledDirectory } catch { }
}
$manifest = Join-Path $env:ProgramData 'Epic\UnrealEngineLauncher\LauncherInstalled.dat'
if (Test-Path -LiteralPath $manifest) {
    try {
        $installed = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
        $candidates += @($installed.InstallationList | Where-Object { $_.AppName -eq 'UE_5.8' } | ForEach-Object { $_.InstallLocation })
    } catch { }
}
$candidates += (Join-Path $env:ProgramFiles 'Epic Games\UE_5.8')
$candidates += (Join-Path ([Environment]::GetFolderPath('UserProfile')) 'Epic Games\UE_5.8')
foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath (Join-Path $candidate 'Engine\Binaries\Win64\UnrealEditor.exe'))) {
        return (Resolve-Path -LiteralPath $candidate).Path
    }
}
throw 'UE 5.8 was not found. Install UE 5.8 for source development, then pass -EngineRoot "D:\Epic Games\UE_5.8" or set SWARMCC_UE_ROOT. The standalone Runtime does not need UE installed.'
