# Internal helpers shared by the packaged Windows launchers. PowerShell 5.1.

function Find-DemoPackageRoot {
    param([string]$StartDirectory)
    $candidate = [IO.Path]::GetFullPath($StartDirectory)
    for ($i = 0; $i -lt 6; $i++) {
        if (Test-Path -LiteralPath (Join-Path $candidate 'Runtime/Windows') -PathType Container) { return $candidate }
        $parent = Split-Path -Parent $candidate
        if (-not $parent -or $parent -eq $candidate) { break }
        $candidate = $parent
    }
    throw '未找到 Runtime\Windows。请先完整解压交付 ZIP，再从解压目录运行脚本；不要直接在压缩包内运行。'
}

function Get-DemoPaths {
    param([string]$PackageRoot)
    $runtime = Join-Path $PackageRoot 'Runtime/Windows'
    $project = Join-Path $runtime 'SwarmCCGimbal'
    $nested = Join-Path $project 'Binaries/Win64/SwarmCCGimbal.exe'
    $launcher = Join-Path $runtime 'SwarmCCGimbal.exe'
    $exe = $null
    foreach ($candidate in @($nested, (Join-Path $project 'Binaries/Win64/SwarmCCGimbal-Win64-Shipping.exe'), $launcher)) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { $exe = $candidate; break }
    }
    [pscustomobject]@{
        Root = $PackageRoot; Runtime = $runtime; Project = $project; Exe = $exe
        NestedExe = $nested; LauncherExe = $launcher
        Logs = Join-Path $PackageRoot 'logs'
        Guide = Join-Path $PackageRoot 'docs/部署与使用指南.html'
        VCRedist = Join-Path $PackageRoot 'Prerequisites/vc_redist.x64.exe'
        GameInput = Join-Path $PackageRoot 'Prerequisites/GameInputRedist.msi'
    }
}

function Test-DemoWritableDirectory {
    param([string]$Directory)
    $probe = $null
    try {
        [IO.Directory]::CreateDirectory($Directory) | Out-Null
        $probe = Join-Path $Directory ('.swarmcc-write-test-' + [Guid]::NewGuid().ToString('N') + '.tmp')
        [IO.File]::WriteAllText($probe, 'write-check')
        return $true
    } catch { return $false }
    finally {
        if ($probe -and (Test-Path -LiteralPath $probe -PathType Leaf)) {
            Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
        }
    }
}

function Get-DemoEnvironment {
    param([string]$StartDirectory)
    $errors = New-Object 'System.Collections.Generic.List[string]'
    $warnings = New-Object 'System.Collections.Generic.List[string]'
    $paths = $null
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) {
        $errors.Add('需要 64 位 Windows 10/11；本包不是 Mac、Linux 或 32 位 Windows 版本。')
    }
    try {
        $paths = Get-DemoPaths (Find-DemoPackageRoot $StartDirectory)
        if (-not (Test-DemoWritableDirectory $paths.Logs)) {
            $errors.Add('解压目录不可写。请移到有写入权限的本地目录，不要放在 Program Files 或只读介质中。')
        }
        if (-not (Test-DemoWritableDirectory (Join-Path $paths.Project 'Saved'))) {
            $errors.Add('Runtime\Windows\SwarmCCGimbal\Saved 不可写，UE 无法保存日志和运行配置。')
        }
        if (-not $paths.Exe) { $errors.Add('缺少打包的 SwarmCCGimbal.exe。请重新完整解压交付包。') }
        elseif ((Get-Item -LiteralPath $paths.Exe).Length -lt 1024) { $errors.Add('SwarmCCGimbal.exe 大小异常，文件可能未完整解压。') }
        $required = @(
            'Web/index.html', 'Web/styles.css', 'Web/app.js', 'Web/core.js',
            'Web/mission-control.js', 'Web/mission-control.css', 'Web/input-control.js',
            'Web/input-preferences.js', 'Web/input-preferences.css',
            'Web/map-interaction.js', 'Web/coverage-geometry.js', 'Web/coverage-model.js',
            'Web/assets/map.jpg', 'Web/assets/terrain-height.png', 'Web/assets/terrain-contours.svg',
            'Data/terrain.json', 'Data/terrain.jpg'
        )
        foreach ($relative in $required) {
            $file = Join-Path $paths.Project $relative
            if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { $errors.Add('缺少运行文件：' + $relative) }
            elseif ((Get-Item -LiteralPath $file).Length -eq 0) { $errors.Add('运行文件为空：' + $relative) }
        }
        if (-not (Test-Path -LiteralPath (Join-Path $paths.Project 'Content') -PathType Container)) {
            $errors.Add('缺少 UE Content 目录，打包资源不完整。')
        }
        if (-not (Test-Path -LiteralPath $paths.Guide -PathType Leaf)) { $warnings.Add('未找到 docs\部署与使用指南.html。') }

        $vc = $null
        foreach ($key in @('HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\VisualStudio\14.0\VC\Runtimes\x64')) {
            try {
                $item = Get-ItemProperty -LiteralPath $key -ErrorAction Stop
                if ($item.Installed -eq 1) { $vc = $item; break }
            } catch { }
        }
        $appLocalVC = $false
        if ($paths.Exe) { $appLocalVC = Test-Path -LiteralPath (Join-Path (Split-Path -Parent $paths.Exe) 'vcruntime140.dll') -PathType Leaf }
        if (-not $vc -and -not $appLocalVC) {
            $warnings.Add('未检测到 Microsoft Visual C++ x64 运行库。若启动报 VCRUNTIME/MSVCP 缺失，请手动运行 Prerequisites\vc_redist.x64.exe。')
        }
        if (-not (Test-Path -LiteralPath $paths.VCRedist -PathType Leaf)) { $warnings.Add('包内缺少 Prerequisites\vc_redist.x64.exe；依赖安装需另行准备。') }
        if (-not (Test-Path -LiteralPath $paths.GameInput -PathType Leaf)) { $warnings.Add('包内未附 GameInputRedist.msi；当前鼠标/键盘演示不需要手柄配置。') }
    } catch { $errors.Add($_.Exception.Message) }
    [pscustomobject]@{ Ok = ($errors.Count -eq 0); Paths = $paths; Errors = $errors.ToArray(); Warnings = $warnings.ToArray() }
}

function Get-DemoServiceStatus {
    $state = $null; $stateError = $null; $pageCode = $null; $pageError = $null
    try { $state = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/api/state' -TimeoutSec 2 -ErrorAction Stop }
    catch { $stateError = $_.Exception.Message }
    $isUE = ($null -ne $state -and $state.source -eq 'UE_LOCAL_SIMULATION')
    if ($isUE) {
        try {
            $page = Invoke-WebRequest -Uri 'http://127.0.0.1:8765/' -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
            $pageCode = [int]$page.StatusCode
        } catch { $pageError = $_.Exception.Message }
    }
    $listening = $isUE
    $owner = $null
    try {
        $connections = @(Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction Stop)
        if ($connections.Count -gt 0) { $listening = $true; $owner = @($connections | Select-Object -ExpandProperty OwningProcess -Unique) }
    } catch {
        if (-not $listening) {
            $tcp = New-Object Net.Sockets.TcpClient
            try {
                $pending = $tcp.BeginConnect('127.0.0.1', 8765, $null, $null)
                if ($pending.AsyncWaitHandle.WaitOne(500)) { $tcp.EndConnect($pending); $listening = $true }
            } catch { } finally { $tcp.Dispose() }
        }
    }
    [pscustomobject]@{ IsUE = $isUE; Listening = $listening; OwnerIds = $owner; State = $state
        PageStatus = $pageCode; Ready = ($isUE -and $pageCode -eq 200); StateError = $stateError; PageError = $pageError }
}

function Write-DemoLog {
    param([string]$Message, [string]$LogPath, [string]$Level = 'INFO')
    $line = '[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] [' + $Level + '] ' + $Message
    Write-Host $line
    if ($LogPath) {
        try { Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8 -ErrorAction Stop }
        catch { Write-Host ('[WARN] 无法写入日志文件：' + $LogPath + '；请保留本窗口中的错误信息。') }
    }
}
