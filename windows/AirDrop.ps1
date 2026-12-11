$ErrorActionPreference = 'Stop'
$files = @($args)
$wsl = "$env:SystemRoot\System32\wsl.exe"
$usb = "$env:ProgramFiles\usbipd-win\usbipd.exe"
$distro = 'Ubuntu-24.04'
$hw = '2357:011e'
$attached = $false
$failed = $false
function Invoke-Backend([string]$mode) {
    & $wsl -d $distro -u root --exec /usr/local/lib/airdrop-wsl/session $mode
    if ($LASTEXITCODE) { throw "AirDrop $mode failed. Check the message above." }
}
try {
    if ($env:DROPDOCK_ACTION -eq 'release') { $attached = $true; return }

    $dev = @((& $usb state | ConvertFrom-Json).Devices | Where-Object { $_.InstanceId -like 'USB\VID_2357&PID_011E\*' -and $_.BusId })
    if ($dev.Count -ne 1) { throw 'Plug in your TP-Link T2U Nano and try again.' }
    if (!$dev[0].PersistedGuid) { throw 'USB sharing is disabled for the T2U Nano.' }
    if (!$dev[0].ClientIPAddress -and (Get-NetAdapter -Physical | Where-Object { $_.InterfaceDescription -eq 'TP-Link Wireless Nano USB Adapter' -and $_.Status -eq 'Up' })) { throw 'Disconnect the T2U Nano from regular Wi-Fi before using it for AirDrop.' }
    Write-Host 'Starting AirDrop on the T2U Nano...'
    $uid = & $wsl -d $distro --exec id -u
    if ($LASTEXITCODE -or !$uid -or $uid -eq '0') { throw 'Configure a regular default user in Ubuntu first.' }
    $env:DROPDOCK_HOME = $PSScriptRoot
    $env:WSLENV = 'DROPDOCK_HOME/p:' + $env:WSLENV
    Invoke-Backend prepare
    if (!$dev[0].ClientIPAddress) {
        & $usb attach --wsl --hardware-id $hw
        if ($LASTEXITCODE) { throw 'Could not attach your Wi-Fi adapter to WSL.' }
    }
    $attached = $true
    Invoke-Backend start
    if ($env:DROPDOCK_ACTION -eq 'prepare') { $attached = $false; return }
    if ($files.Count) {
        & $wsl -d $distro --exec /usr/local/lib/airdrop-wsl/transfer send @files
    } else {
        & $wsl -d $distro --exec /usr/local/lib/airdrop-wsl/transfer receive
    }
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 130) { throw 'Transfer ended. See details above.' }
} catch { Write-Output ("ERROR " + $_.Exception.Message); $failed = $true }
finally {
    if ($attached) {
        & $wsl -d $distro -u root --exec /usr/local/lib/airdrop-wsl/session stop
        if ($LASTEXITCODE -eq 0) { & $usb detach --hardware-id $hw }
    }
}
if (!$env:DROPDOCK_ACTION -and ($files.Count -or $failed)) { Read-Host 'Press Enter to close' | Out-Null }
if ($failed) { exit 1 }
