#Requires -RunAsAdministrator
$ErrorActionPreference='Stop'
$exe=Join-Path $env:LOCALAPPDATA 'Dropdock\Dropdock.exe'
if(!(Test-Path $exe)){throw 'Install Dropdock first.'}
if(!(Get-NetFirewallRule -Name 'Dropdock.Flick.Private' -ErrorAction SilentlyContinue)){
    New-NetFirewallRule -Name 'Dropdock.Flick.Private' -DisplayName 'Dropdock Flick (private local network)' -Program $exe -Direction Inbound -Action Allow -Protocol TCP -LocalPort 48173 -RemoteAddress LocalSubnet -Profile Private -InterfaceType Wired,Wireless -EdgeTraversalPolicy Block | Out-Null
}
