param([Parameter(Mandatory=$true)][string]$Item, [Parameter(Mandatory=$true)][string]$LinuxUser)
$ErrorActionPreference = 'Stop'
if ($LinuxUser -notmatch '^[a-z_][a-z0-9_-]*$') { throw 'Invalid Linux user' }
$src = '\\wsl.localhost\Ubuntu-24.04\home\' + $LinuxUser + '\.local\share\airdrop-inbox\'
$dst = Join-Path $env:USERPROFILE 'Downloads\AirDrop'
function Copy-Received([string]$path,[string]$folder) {
    $leaf = [IO.Path]::GetFileName($path)
    if (!$leaf -or $leaf -match '[\\/:*?"<>|\x00-\x1F]|[. ]$|^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)') {throw 'Unsupported file name'}
    $attr = [IO.File]::GetAttributes($path)
    if ($attr -band [IO.FileAttributes]::ReparsePoint) {throw 'Symlinks are not supported'}
    $target = Join-Path $folder $leaf
    for ($n=1; Test-Path -LiteralPath $target; $n++) {
        $target = Join-Path $folder ('{0} ({1}){2}' -f [IO.Path]::GetFileNameWithoutExtension($leaf),$n,[IO.Path]::GetExtension($leaf))
    }
    if ($attr -band [IO.FileAttributes]::Directory) {
        [void][IO.Directory]::CreateDirectory($target)
        foreach ($child in [IO.Directory]::GetFileSystemEntries($path)) { Copy-Received $child $target }
    } else {
        $tmp = Join-Path $folder ([guid]::NewGuid().ToString()+'.partial')
        [IO.File]::Copy($path,$tmp,$false)
        Set-Content -LiteralPath $tmp -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3" -Encoding Ascii
        [IO.File]::Move($tmp,$target)
        Write-Host "Saved $target"
    }
}
if ($Item -ne [IO.Path]::GetFileName($Item) -or $Item -in @('.','..')) { throw 'Invalid path' }
[void][IO.Directory]::CreateDirectory($dst)
Copy-Received ($src+$Item) $dst
