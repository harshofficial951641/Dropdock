"""Exercise the real radio interface locally without contacting a peer."""
import os
from pathlib import Path
import socket
import subprocess
import time
import select

nic = socket.if_nametoindex('awdl0')
addr = next(socket.inet_ntop(socket.AF_INET6, bytes.fromhex(r.split()[0]))
            for r in Path('/proc/net/if_inet6').read_text().splitlines()
            if r.endswith('awdl0') and r.startswith('fe80'))
with subprocess.Popen(['python3', '-u', 'wsl/nearby.py', 'dd-012345abcdef'],
                      stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                      stderr=subprocess.PIPE) as p:
    try:
        assert select.select([p.stderr], [], [], 12)[0]
        line = p.stderr.readline()
        if line != b'LISTENING\n':
            raise RuntimeError(line + p.stderr.read())
        if p.poll() is not None:
            raise RuntimeError(p.stderr.read())
        with socket.socket(socket.AF_INET6) as client:
            client.settimeout(4)
            client.connect((addr, 48173, 0, nic))
            assert select.select([p.stderr], [], [], 3)[0]
            assert p.stderr.readline().strip() == b'OPEN'
            data = os.urandom(1024)
            client.sendall(data)
            assert select.select([p.stdout], [], [], 3)[0]
            assert p.stdout.read(len(data)) == data
            p.stdin.write(data)
            p.stdin.flush()
            assert client.recv(len(data), socket.MSG_WAITALL) == data
            print('Local IPv6 stream on awdl0 passed both directions')
    finally:
        p.terminate()
