# Dropdock

An experimental Windows bridge for the native AirDrop menu. The PC keeps Ethernet for ordinary networking while a dedicated USB Wi-Fi adapter handles the nearby radio link. No shared router is required for the AirDrop link.

**Developer preview.** The Windows tray app has manual AirDrop acceptance, sending, a date-grouped Library and a paired iPhone companion. Use the hardware setup below before installing. No code-signed Windows installer is distributed.

## Desktop

With Node 24 and the hardware setup complete, run these commands in PowerShell from the repository root.

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
./windows/Install.ps1 -Startup -Receive -DeviceName "Windows PC"
```

Open Dropdock from Start. Close hides the app. Quit from the tray to release the adapter. Settings controls startup and receiving. Library indexes the current contents of Downloads/AirDrop. Select an item to reveal it in Explorer. Do not run the standalone CLI alongside the tray app.

## Flick and Share Sheet

1. To allow the local network path, run windows/Allow-Flick.ps1 as administrator. It allows TCP 48173 only for the installed program, Private profile, local subnet. Disconnect Flick in Settings to revoke the connection. Remove the firewall rule with `Remove-NetFirewallRule -Name Dropdock.Flick.Private`.
2. With the iOS build installed, open Settings → Connect iPhone for Flick. Scan the private QR code with Camera, confirm the PC name in Dropdock and allow local networking. Anyone with this code can send files. Windows stores the pairing encrypted for your account. iOS stores it in Keychain.
3. Open Photos, Files or another app and choose Share → Dropdock. Look in More if the extension is hidden. The source controls which files it exports. Share up to 100 items. Videos and files are staged locally and streamed in 512 KiB pieces, up to 32 GiB each subject to available storage and iOS extension limits. URLs are saved as text. The standalone photo picker has a 32 MiB limit.
4. A small preview is sent before release. Drag up and release or tap Send to transfer. A received file appears after the original has reached disk. Cancel before sending to discard the preview. Partial batches can leave completed files in Library.

Flick first tries the paired private IPv4 address over Wi-Fi or Ethernet. Its experimental fallback uses Bonjour and Apple peer-to-peer networking to reach the WSL awdl0 listener. Keep receiving on, both devices nearby and Wi-Fi and Bluetooth enabled. Different routers or mobile data do not prevent native nearby AirDrop. Flick interoperability over the radio needs physical verification. There is no hosted relay or long-distance cellular service.

### iOS development

The Swift package uses xtool and an installed Darwin SDK. Use your own bundle IDs and signing team. xtool 1.24.0 signs nested targets with the wrong entitlements. This project targets [xtool 27c3022](https://github.com/xtool-org/xtool/commit/27c3022a2c029a18c3ce25915b4233caf823d6a0) with the small local patch in ios/xtool-keychain.patch to let the Share extension read the parent app pairing. Apply the patch only to a dedicated checkout of xtool, adjusting both bundle IDs for your project. Build xtool with its Linux prerequisites. From ios run `xtool dev build --sign --ipa` then `python3 ../tests/verify_ios.py xtool/Dropdock.ipa` before installation. Keep all provisioning profiles, device data and IPAs private.


## What has worked

- An iPhone discovered a Windows 11 PC and sent an 81,818-byte JPEG to it. The file reached the Windows Downloads folder after manual acceptance. This was a local installation of the core, before parameterizing the paths for this repository.
- An isolated Linux test sent and received a generated 256 KiB file with matching SHA-256 hashes. That test does not exercise the radio.
- Windows to an actual Apple device, iPad and Mac interoperability, and a test with both endpoints off infrastructure Wi-Fi remain unverified.

## Hardware and software

Windows 11 x64, Ethernet, TP-Link Archer T2U Nano (USB product ID 2357:011e), Bluetooth LE advertising, usbipd-win 5, WSL 2 with Ubuntu-24.04 and systemd, and a normal non-root Ubuntu default user with a home under /home. The Windows helper uses .NET Framework and Windows metadata.

The receiver uses [Owly 0.4.3](https://github.com/t4t5/owly/releases/tag/v0.4.3) with the [WSL-Drop driver approach](https://github.com/BFTing/wsl-drop/tree/d8125c4508f05dc602a2a2b2ac15ed8427c9d798). Owly flags this chipset as unreliable. In one local test the faster setting stalled before the prompt. Channel 6 with aggregation disabled and a 12 Mbit/s radio setting worked. This is not a file transfer speed guarantee.

## Setup for developers

Use a dedicated test distribution. Review the scripts and upstream driver changes first. The driver runs in the shared WSL kernel. Do not run two AirDrop stacks together. These instructions assume a clean installation without another receiver or Linux Bluetooth service.

1. Follow [Microsoft's USB passthrough guide](https://learn.microsoft.com/windows/wsl/connect-usb). Bind only the dedicated adapter with `usbipd bind --hardware-id 2357:011e` from elevated PowerShell. Check the usbipd firewall scope before binding on an untrusted network. Do not force binding. While attached, this adapter is unavailable to Windows.
2. In Ubuntu, install Owly from its release, plus NetworkManager, iw, wireless-regdb, python3-dbus and python3-gi. Keep the WSL Ethernet interface unmanaged. Use the pinned WSL-Drop source above for its `wsl/build-rtw88.sh` and accompanying patches only. Build as root against the exact running kernel with `sudo env LOCALVERSION= bash wsl/build-rtw88.sh` from that checkout. Allow roughly 15 GB of temporary disk. Skip the upstream tray installer, which enables automatic acceptance. Confirm the modules in /opt/airdrop-wsl/rtw88 match `uname -r` before loading. Rebuild after kernel updates.
3. From this repository's root in Ubuntu, install the on-demand services below only after checking for conflicting files. The shim occupies the BlueZ service name while active.
4. In Windows PowerShell run `./windows/Build.ps1` from this repository. Keep the checkout on a local Windows drive.

```sh
sudo install -d /etc/owly /usr/local/lib/airdrop-wsl
sudo install -m 755 wsl/transfer wsl/session wsl/rtw88-load wsl/bluez-shim /usr/local/lib/airdrop-wsl/
sudo install -m 644 wsl/radio.toml /etc/owly/
sudo install -m 644 wsl/airdrop-bluez-shim.conf /etc/dbus-1/system.d/
sudo install -m 644 wsl/airdrop-*.service /etc/systemd/system/
echo 'WIN_APP_DIR="/run/airdrop-wsl"' | sudo tee /etc/airdrop-wsl.conf
sudo systemctl daemon-reload
sudo systemctl reload dbus
```

## Standalone CLI

Run `./windows/AirDrop.ps1` to receive. On the nearby device enable Bluetooth and Wi-Fi, use AirDrop's Everyone setting temporarily, then choose Share → AirDrop → Windows PC. Inspect the incoming request before entering y within 15 seconds. Files are staged in Ubuntu and copied to Downloads/AirDrop with the Windows Internet zone marker. Close with Ctrl+C.

To send, pass one or more local files to the same PowerShell script. Keep the destination unlocked, check the device name and select the number. Device names alone do not authenticate the owner. Only accept transfers you expect. The receiver is visible to nearby devices during use.

To stop manually, close both commands, stop airdrop-radio and airdrop-bluez-shim in Ubuntu, then run `usbipd detach --hardware-id 2357:011e` in Windows. To revoke the persistent USB share, use elevated `usbipd unbind --hardware-id 2357:011e`.

## Test

Run `npm run build` and `npm test` on Windows. With the direct listener stopped and awdl0 running, `python3 tests/nearby.py` in WSL exercises the local IPv6 stream only.

Run `sudo bash tests/loopback.sh` in WSL with Owly installed. The test creates two temporary network namespaces, transfers random bytes between them and checks equality. No phone or real photo is used.

## Credits

Made by Harsh Jain. Brand marks and signature belong to Harsh Jain. Geist font license is included in desktop/assets.

The BlueZ bridge, loader and service configuration adapt [WSL-Drop](https://github.com/BFTing/wsl-drop) under its [MIT notice](WSL-Drop-LICENSE). Owly, the Linux kernel, firmware and usbipd-win are separate dependencies. No upstream driver binaries or firmware are included. AirDrop is an Apple trademark. This independent project is unaffiliated with Apple, Microsoft or TP-Link.
