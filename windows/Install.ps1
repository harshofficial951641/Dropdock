param([switch]$Startup,[switch]$Receive,[string]$DeviceName='Windows PC')
$ErrorActionPreference='Stop'
if (Get-Process Dropdock -ErrorAction SilentlyContinue) { throw 'Quit Dropdock from the tray first.' }
if ($DeviceName -notmatch '^[\p{L}\p{N} ._-]{1,40}$') {throw 'Invalid device name'}
$target=Join-Path $env:LOCALAPPDATA 'Dropdock'
$src=Split-Path $PSScriptRoot
Push-Location $src
try {
    & "$PSScriptRoot\Build.ps1"
    & npm.cmd run build
    if ($LASTEXITCODE) {throw 'TypeScript failed'}
    $app=Join-Path $target 'resources\app'
    [void][IO.Directory]::CreateDirectory($app)
    & robocopy.exe node_modules\electron\dist $target /E /XF default_app.asar electron.exe /NFL /NDL /NJH /NJS /NP /R:1 /W:1
    if ($LASTEXITCODE -gt 7) {throw 'Runtime copy failed'}
    Copy-Item node_modules\electron\dist\electron.exe "$target\Dropdock.exe" -Force
    Copy-Item desktop,dist,windows,wsl,package.json,package-lock.json -Destination $app -Recurse -Force
    & npm.cmd ci --prefix $app --ignore-scripts --omit=dev --no-fund --no-audit
    if ($LASTEXITCODE) {throw 'Dependency installation failed'}
    $prefs=Join-Path $env:APPDATA 'dropdock'
    [void][IO.Directory]::CreateDirectory($prefs)
    if (!(Test-Path "$prefs\settings.json") -or $Receive) {
        [IO.File]::WriteAllText("$prefs\settings.json",(@{name=$DeviceName;active=[bool]$Receive}|ConvertTo-Json))
    }
    if ($Startup) {
        New-ItemProperty HKCU:\Software\Microsoft\Windows\CurrentVersion\Run -Name Dropdock -PropertyType String -Value ('"'+$target+'\Dropdock.exe" --tray') -Force | Out-Null
    }
    foreach ($location in 'DesktopDirectory','Programs') {
        $link=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath($location)) 'Dropdock.lnk'))
        $link.TargetPath="$target\Dropdock.exe"
        $link.WorkingDirectory=$target
        $link.IconLocation="$app\desktop\assets\dropdock.ico,0"
        $link.Save()
    }
    Write-Output "Installed $target\Dropdock.exe"
} finally {Pop-Location}
