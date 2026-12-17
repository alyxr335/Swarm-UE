param([string]$EngineRoot='', [switch]$BuildOnly, [switch]$Recompile, [switch]$NoBrowser, [switch]$Offscreen, [switch]$Evidence, [int]$Width=1280, [int]$Height=800, [ValidateSet(8766,8767,8768)][int]$Port=8766)
$ErrorActionPreference='Stop'
$plugin=Split-Path $PSScriptRoot -Parent
$project=Split-Path (Split-Path $plugin -Parent) -Parent
$web=Join-Path $project 'Web\scenario-studio'
$engine=& (Join-Path $project 'tools\Resolve-UEEngine.ps1') -EngineRoot $EngineRoot
$buildInfo=Get-Content -LiteralPath "$engine\Engine\Build\Build.version" -Raw | ConvertFrom-Json
if ($buildInfo.MajorVersion -ne 5 -or $buildInfo.MinorVersion -ne 8) { throw 'Use Unreal Engine 5.8 (tested on 5.8.4).' }
if (!(Test-Path -LiteralPath "$web\index.html")) { throw 'Missing Web/scenario-studio. Keep the two module directories together.' }
$hash=[Security.Cryptography.SHA256]::Create()
function Get-StudioDigest([string]$Text) {
  return [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text))).Replace('-','')
}
$cache=Join-Path $env:USERPROFILE ('AppData\Local\SwarmCC-ScenarioStudio\UE58-'+(Get-StudioDigest $project).Substring(0,10))
if ($env:SCENARIO_STUDIO_CACHE) { $cache=Join-Path $env:SCENARIO_STUDIO_CACHE ('UE58-'+(Get-StudioDigest $project).Substring(0,10)) }
if ($Port -ne 8766) { $cache+="-$Port" }
if ($cache -match '[^\x00-\x7F]') { throw 'Set SCENARIO_STUDIO_CACHE to a writable ASCII-only directory.' }
$up=Join-Path $cache 'ScenarioPreview.uproject'
$dest=Join-Path $cache 'Plugins\ScenarioStudio'
Write-Host "Preview project: $up"
$base="http://127.0.0.1:$Port/"
$state=$null
try { $state=Invoke-RestMethod -Uri ($base+'studio/state') -TimeoutSec 2 } catch {}
if ($state) {
  if ($state.product -ne 'ScenarioStudio' -or $state.workspace -ne (Get-StudioDigest $project).Substring(0,10)) {throw "Port $Port is already occupied by a different preview."}
  if ($state.studioVersion -ne '1.1' -or $state.cameraVersion -ne 2 -or $state.missionVersion -ne 1) {throw 'An older preview is running. Close that preview or start the new version on a free preview port.'}
  if ($BuildOnly -or $Recompile) {throw 'Close the running native preview before compiling.'}
  if (!$NoBrowser -and !$Offscreen) { Start-Process -FilePath $base }
  Write-Host 'An existing preview is running. Use the web interface to connect.'
  return
}
function Copy-StudioFile([string]$From,[string]$To) {
  $dir=Split-Path $To -Parent
  [IO.Directory]::CreateDirectory($dir) | Out-Null
  $digest=(Get-FileHash -Algorithm SHA256 -LiteralPath $From).Hash
  if (!(Test-Path -LiteralPath $To) -or (Get-FileHash -Algorithm SHA256 -LiteralPath $To).Hash -ne $digest) {
    Copy-Item -LiteralPath $From -Destination $To -Force
    # UBT uses timestamps. A newer copy from an archive can have an older modification time.
    [IO.File]::SetLastWriteTimeUtc($To,[DateTime]::UtcNow)
  }
  return $digest
}
$tokens=@("$engine-$($buildInfo.Changelist)")
foreach ($file in Get-ChildItem -LiteralPath "$plugin\Preview" -File -Recurse -Filter '*.template' | Sort-Object FullName) {
  $name=$file.FullName.Substring(("$plugin\Preview\").Length) -replace '\.template$',''
  $tokens+=Copy-StudioFile $file.FullName (Join-Path $cache $name)
}
$tokens+=Copy-StudioFile "$plugin\ScenarioStudio.uplugin" "$dest\ScenarioStudio.uplugin"
foreach ($sub in @('Source','Content')) {
  if (!(Test-Path -LiteralPath "$plugin\$sub")) { continue }
  foreach ($file in Get-ChildItem -LiteralPath "$plugin\$sub" -File -Recurse | Sort-Object FullName) {
    $name=$file.FullName.Substring($plugin.Length+1)
    $digest=Copy-StudioFile $file.FullName (Join-Path $dest $name)
    if ($sub -eq 'Source') {
      $tokens+=($name+$digest)
      if ($Recompile) { [IO.File]::SetLastWriteTimeUtc((Join-Path $dest $name),[DateTime]::UtcNow) }
    }
  }
}
[IO.Directory]::CreateDirectory("$cache\Content")|Out-Null
$signature=Get-StudioDigest ($tokens -join '|')
$stamp=Join-Path $cache 'build-signature.txt'
if ($Recompile -or !(Test-Path -LiteralPath "$dest\Binaries\Win64\UnrealEditor-ScenarioStudio.dll") -or !(Test-Path -LiteralPath $stamp) -or (Get-Content -LiteralPath $stamp -Raw) -ne $signature) {
  $dotnet=Join-Path $engine 'Engine\Binaries\ThirdParty\DotNet\10.0\win-x64\dotnet.exe'
  $ubt=Join-Path $engine 'Engine\Binaries\DotNET\UnrealBuildTool\UnrealBuildTool.dll'
  & $dotnet $ubt ScenarioPreviewEditor Win64 Development "-Project=$up" -WaitMutex -NoHotReloadFromIDE -MaxParallelActions=2 -NoUBA -NoUBTMakefiles "-Log=$cache\studio-build.log"
  if ($LASTEXITCODE -ne 0) { throw "Native build failed. Check $cache\studio-build.log" }
  [IO.File]::WriteAllText($stamp,$signature)
}
if ($BuildOnly) {return}
$exe=Join-Path $engine 'Engine\Binaries\Win64\UnrealEditor.exe'
$params=@(('"{0}"' -f $up),'/Engine/Maps/Entry?game=/Script/ScenarioStudio.ScenarioStudioGameMode','-game','-NoSplash','-NoSound','-NoP4','-NoLiveCoding','-NoScreenMessages','-windowed','-ForceRes',"-ResX=$Width","-ResY=$Height",'-dx11',('-StudioRoot="{0}"' -f $web),('-StudioWorkspace='+(Get-StudioDigest $project).Substring(0,10)),'-log=NativeStudio.log')
$params+="-StudioPort=$Port"
if ($Evidence) { $params+='-StudioEvidence' }
if ($Offscreen) { $params+=@('-RenderOffscreen','-unattended');$win='Hidden' } else { $win='Normal' }
$process=Start-Process -FilePath $exe -WorkingDirectory $cache -ArgumentList $params -WindowStyle $win -PassThru
Write-Host "Native preview PID $($process.Id)"
for ($i=0;$i -lt 220;$i++) {
  if ($process.HasExited) {throw "Native preview exited. Check $cache\Saved\Logs\NativeStudio.log"}
  # The first game tick can be delayed by local shader compilation.
  try { $state=Invoke-RestMethod -Uri ($base+'studio/state') -TimeoutSec 90 } catch { $state=$null }
  if ($state.ready -and $state.workspace -eq (Get-StudioDigest $project).Substring(0,10)) {
    if ($state.studioVersion -ne '1.1' -or $state.cameraVersion -ne 2 -or $state.missionVersion -ne 1) {throw 'Outdated plugin loaded. Close this preview and launch again with -Recompile.'}
    Write-Host "Ready: $base"
    if (!$NoBrowser -and !$Offscreen) { Start-Process -FilePath $base }
    return
  }
  Start-Sleep -Seconds 1
}
throw "UE startup took longer than expected. Check $cache\Saved\Logs\NativeStudio.log"
