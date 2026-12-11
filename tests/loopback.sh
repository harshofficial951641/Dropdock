#!/bin/bash
# Run as root in a disposable network namespace. No hardware or real files involved.
set -euo pipefail
unshare -n bash -eu <<'TEST'
set -eu
cd "$(mktemp -d /tmp/dropdock-test-XXXXXXXX)"
mkdir recv
dd if=/dev/urandom of='Test file.bin' bs=1024 count=256 status=none
unshare -n sleep 90 &
peer=$!
trap 'kill "$peer" 2>/dev/null || true; rm -f -- "Test file.bin" "recv/Test file.bin" rx.log tx.log; rmdir recv; rmdir "$PWD"' EXIT
sleep .2
ip link add adqa0 type veth peer name adqa1
ip link set adqa1 netns "$peer"
ip link set lo up
ip link set adqa0 up
nsenter -t "$peer" -n ip link set lo up
nsenter -t "$peer" -n ip link set adqa1 up
sleep 2
ip -6 -br addr
nsenter -t "$peer" -n ip -6 -br addr
printf 'y\n' | nsenter -t "$peer" -n timeout -s INT 45 owly receive --iface adqa1 --name TestApple --dir "$PWD/recv" >rx.log 2>&1 &
rx=$!
sleep 1
owly browse --iface adqa0 --name TestWindows --seconds 4 --no-ble || true
timeout 25 owly send --iface adqa0 --name TestWindows --to TestApple --seconds 8 --no-ble -- 'Test file.bin' >tx.log 2>&1 || true
cat tx.log | tr '\r' '\n' | tail -5
cat rx.log | tail -10
kill -INT "$rx" 2>/dev/null || true
wait "$rx" || true
sha256sum 'Test file.bin' 'recv/Test file.bin'
cmp 'Test file.bin' 'recv/Test file.bin'
echo 'Byte comparison passed'
rm -f -- 'Test file.bin' 'recv/Test file.bin'
TEST
