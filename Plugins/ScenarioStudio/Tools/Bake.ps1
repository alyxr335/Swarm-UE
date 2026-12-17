param([string]$EngineRoot='', [string]$Textures)
$ErrorActionPreference='Stop'
$plugin=Split-Path $PSScriptRoot -Parent
$repo=Split-Path (Split-Path $plugin -Parent) -Parent
$engine=& (Join-Path $repo 'tools\Resolve-UEEngine.ps1') -EngineRoot $EngineRoot
$cache=Join-Path $env:USERPROFILE ('AppData\Local\SwarmCC-ScenarioStudio\Bake-'+[Guid]::NewGuid().ToString('N').Substring(0,7))
$up="$cache\StudioKit.uproject"
[IO.Directory]::CreateDirectory("$cache\Content") | Out-Null
[IO.Directory]::CreateDirectory("$cache\Textures") | Out-Null
[IO.Directory]::CreateDirectory("$cache\Plugins\ScenarioStudio\Content") | Out-Null
[IO.File]::WriteAllText($up,'{"FileVersion":3,"EngineAssociation":"5.8","Plugins":[{"Name":"ScenarioStudio","Enabled":true},{"Name":"PythonScriptPlugin","Enabled":true},{"Name":"EditorScriptingUtilities","Enabled":true}]}')
[IO.File]::WriteAllText("$cache\Plugins\ScenarioStudio\ScenarioStudio.uplugin",'{"FileVersion":3,"Version":1,"FriendlyName":"Scenario Studio asset bake","CanContainContent":true}')
foreach ($name in @('concrete_wall_004','asphalt_02','aerial_grass_rock','rock_face_03','leaves_forest_ground')) {
 foreach ($suffix in @('','-nor_dx','-arm')) {Copy-Item -LiteralPath "$Textures\$name$suffix.jpg" -Destination "$cache\Textures"}
}
Copy-Item -LiteralPath "$PSScriptRoot\bake_materials.py" -Destination $cache
Write-Host "Kit path: $cache"
& "$engine\Engine\Binaries\Win64\UnrealEditor-Cmd.exe" "$up" -run=pythonscript "-script=$cache\bake_materials.py" -NullRHI -NoSound -NoP4 -Unattended -NoSplash "-abslog=$cache\Bake.log"
if ($LASTEXITCODE -ne 0 -or !(Select-String -Path "$cache\Bake.log" -Pattern 'STUDIO_MATERIALS_COMPLETE' -Quiet)){throw "Check $cache\Bake.log"}
[IO.Directory]::CreateDirectory("$plugin\Content\Materials")|Out-Null
foreach ($name in @('M_StudioSurface','M_StudioWater','M_StudioSky','T_Concrete','T_Asphalt','T_Grass','T_Rock','T_Leaves','T_Leaves_N','T_Leaves_ARM','T_Concrete_N','T_Concrete_ARM','T_Grass_N','T_Grass_ARM','T_Rock_N','T_Rock_ARM','T_Asphalt_N','T_Asphalt_ARM')) {
 Copy-Item -LiteralPath "$cache\Plugins\ScenarioStudio\Content\Materials\$name.uasset" -Destination "$plugin\Content\Materials" -Force
}
