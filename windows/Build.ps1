$ErrorActionPreference = 'Stop'
$fw = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$meta = Join-Path $env:SystemRoot 'System32\WinMetadata'
& "$fw\csc.exe" /nologo /out:"$PSScriptRoot\Bluetooth.exe" /r:"$fw\System.Runtime.dll" /r:"$meta\Windows.Devices.winmd" /r:"$meta\Windows.Foundation.winmd" /r:"$meta\Windows.Storage.winmd" "$PSScriptRoot\Bluetooth.cs"
if ($LASTEXITCODE) { throw 'Could not build the Bluetooth helper.' }
