param([string]$PackageRoot, [switch]$SyncOnly, [switch]$NoArrange, [switch]$Control)
$ErrorActionPreference='Stop'
$source=Split-Path -Parent $PSScriptRoot
if (!$PackageRoot) {
    $name='SwarmCC-Windows-Standalone-Source-20261209'
    $PackageRoot=Join-Path (Split-Path -Parent $source) "$name\$name"
}
$PackageRoot=(Resolve-Path -LiteralPath $PackageRoot).Path
$demo=Join-Path $PackageRoot 'Start-Demo.ps1'
$web=Join-Path $PackageRoot 'Runtime\Windows\SwarmCCGimbal\Web'
if (!(Test-Path -LiteralPath $demo) -or !(Test-Path -LiteralPath (Join-Path $web 'index.html'))) {
    throw 'Standalone package not found. Specify -PackageRoot pointing to the folder containing Start-Demo.ps1.'
}
# Add only Lab pages, never modify the packaged workbench or user-edited files.
$files=@('station.html','station.css','station-core.js','station-map.js','station-monitor.js','station.js',
    'station-planner.css','station-flow.js','station-planner.js',
    'station-a.html','station-a.css','station-a-core.js','station-a-map.js','station-a-monitor.js','station-a.js',
    'station-a-planner.css','station-a-flow.js','station-a-planner.js','station-capacity.css',
    'station-wheel.js','station-signals.css','station-layout.css','station-alerts.js',
    'study.html','study.css','study-model.js','study-import.js','study-scene.js','study.js')
$manifest=Join-Path $web 'station-lab-hashes.json'
$previous=if(Test-Path -LiteralPath $manifest){Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json}
$hashes=[ordered]@{}
$updates=@()
foreach($name in $files) {
    $from=Join-Path "$source\Web" $name
    $to=Join-Path $web $name
    $hashes[$name]=(Get-FileHash -LiteralPath $from).Hash
    if(Test-Path -LiteralPath $to) {
        $hash=(Get-FileHash -LiteralPath $to).Hash
        if($hash -eq $hashes[$name]){continue}
        if(!$previous -or $previous.$name -ne $hash){throw "Local edits detected, leaving runtime untouched: $to"}
    }
    $updates+=$name
}
foreach($name in $updates){Copy-Item -LiteralPath (Join-Path "$source\Web" $name) -Destination (Join-Path $web $name)}
if($updates.Count -or !$previous){$hashes | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding ASCII}
Write-Host "SwarmCC Lab: $($updates.Count) pages/assets updated."
if($SyncOnly){return}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $demo -NoBrowser
if($LASTEXITCODE){throw 'UE startup failed. See the package log.'}
$key=[Guid]::NewGuid().ToString('N').Substring(0,8)
$page=if($Control){'station-a'}else{'station'}
$url="http://127.0.0.1:8765/$page.html?desk=$key"
$browser=@("$env:ProgramFiles\Google\Chrome\Application\chrome.exe","${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe") |
    Where-Object {Test-Path -LiteralPath $_} | Select-Object -First 1
if(!$browser){Start-Process $url;return}
# These are the two visible interactive displays requested by the operator.
Start-Process -FilePath $browser -ArgumentList @("--app=$url",'--new-window') -WindowStyle Normal
if($NoArrange){return}
try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class StationLayout {
  private delegate bool WindowCallback(IntPtr h,IntPtr param);
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback cb,IntPtr param);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int count);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int height,bool repaint);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int command);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
  public static IntPtr Find(string key){
    IntPtr result=IntPtr.Zero;
    EnumWindows((h,param)=>{
      var text=new StringBuilder(512);
      if(IsWindowVisible(h)&&GetWindowText(h,text,512)>0&&text.ToString().Contains(key)&&text.ToString().Contains("SwarmCC")){
        result=h;return false;
      }
      return true;
    },IntPtr.Zero);
    return result;
  }
}
'@
    $ue=Get-Process -Name SwarmCCGimbal | Where-Object {$_.Path -and $_.Path.StartsWith($PackageRoot+'\',[StringComparison]::OrdinalIgnoreCase)} | Select-Object -First 1
    $lower=[IntPtr]::Zero
    for($i=0;$i -lt 35 -and !$lower.ToInt64();$i++){
        Start-Sleep -Milliseconds 180
        $lower=[StationLayout]::Find($key)
    }
    if(!$ue -or !$lower.ToInt64() -or !$ue.MainWindowHandle.ToInt64()){throw 'Place the two windows manually.'}
    $screens=[System.Windows.Forms.Screen]::AllScreens
    $bottom=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    if($screens.Count -gt 1){
        $top=($screens | Where-Object {!$_.Primary} | Sort-Object {$_.WorkingArea.Y} | Select-Object -First 1).WorkingArea
    }else{
        $split=[int][Math]::Max(230,[Math]::Min($bottom.Height*0.49,$bottom.Height-545))
        $top=$bottom
        $top.Height=$split
        $bottom.Y+=$split
        $bottom.Height-=$split
        $top.Width=[int][Math]::Min($top.Width,$split*2.25)
        $top.X+=[int](($bottom.Width-$top.Width)/2)
        $bottom.Width=[int][Math]::Min($bottom.Width,1390)
        $bottom.X+=[int](([System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea.Width-$bottom.Width)/2)
    }
    [void][StationLayout]::ShowWindowAsync($ue.MainWindowHandle,9)
    [void][StationLayout]::ShowWindowAsync($lower,9)
    Start-Sleep -Milliseconds 350
    if(![StationLayout]::MoveWindow($ue.MainWindowHandle,$top.X,$top.Y,$top.Width,$top.Height,$true) -or
       ![StationLayout]::MoveWindow($lower,$bottom.X,$bottom.Y,$bottom.Width,$bottom.Height,$true)){
        Write-Warning 'Could not position one of the two windows. Place it manually.'
    }
    # Place the two displays together without pinning them above other apps.
    [void][StationLayout]::SetWindowPos($lower,[IntPtr]::Zero,0,0,0,0,19)
    [void][StationLayout]::SetWindowPos($ue.MainWindowHandle,$lower,0,0,0,0,19)
    if(!$Control){
        $display=Join-Path $PSScriptRoot 'Station-Display.ps1'
        Start-Process -FilePath powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-STA','-ExecutionPolicy','Bypass','-File',('"' + $display + '"'),$ue.MainWindowHandle.ToInt64(),$lower.ToInt64(),$key)
    }
}catch{Write-Warning $_.Exception.Message}
