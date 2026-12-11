"""Advertise one specific TLS endpoint on awdl0 and forward its opaque stream."""
import os
import re
import select
import socket
import struct
import sys
import time
from pathlib import Path


def dns(name):
    return b''.join(bytes([len(part)]) + part.encode('ascii')
                    for part in name.split('.')) + b'\0'


def response(identifier, ip, port):
    service = '_dropdock._tcp.local'
    instance = identifier + '.' + service
    host = identifier + '.local'

    def record(name, kind, data):
        return dns(name) + struct.pack('!HHIH', kind, 1 if kind == 12 else 32769,
                                       12, len(data)) + data

    return (struct.pack('!6H', 0, 0x8400, 0, 4, 0, 0)
            + record(service, 12, dns(instance))
            + record(instance, 33, struct.pack('!3H', 0, 0, port) + dns(host))
            + record(instance, 16, b'\x03v=1')
            + record(host, 28, socket.inet_pton(socket.AF_INET6, ip)))


def serve(identifier):
    if not re.fullmatch(r'dd-[a-f0-9]{12}', identifier):
        raise ValueError('Invalid service')
    interface = socket.if_nametoindex('awdl0')
    ip = next(socket.inet_ntop(socket.AF_INET6, bytes.fromhex(r.split()[0]))
              for r in Path('/proc/net/if_inet6').read_text().splitlines()
              if r.endswith('awdl0') and r.startswith('fe80'))
    with socket.socket(socket.AF_INET6) as server, socket.socket(
            socket.AF_INET6, socket.SOCK_DGRAM) as mdns:
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind((ip, 48173, 0, interface))
        server.listen(1)
        mdns.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        mdns.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_MULTICAST_IF, interface)
        mdns.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_MULTICAST_HOPS, 255)
        mdns.bind((ip, 5353, 0, interface))
        advert = response(identifier, ip, 48173)
        print('LISTENING', file=sys.stderr, flush=True)
        while True:
            if not Path('/sys/class/net/awdl0').exists():
                return
            for _ in range(3):
                mdns.sendto(advert, ('ff02::fb', 5353, 0, interface))
                time.sleep(.02)
            ready = select.select([server, 0], [], [], 2)[0]
            if 0 in ready:
                return
            if server in ready:
                break
        conn, addr = server.accept()
        if addr[3] != interface:
            conn.close()
            return
        with conn:
            print('OPEN', file=sys.stderr, flush=True)
            while True:
                sources = select.select([conn, 0], [], [], 180)[0]
                if not sources:
                    return
                for source in sources:
                    if source == 0:
                        data = os.read(0, 65536)
                        if not data:
                            return
                        conn.sendall(data)
                    else:
                        data = conn.recv(65536)
                        if not data:
                            return
                        sys.stdout.buffer.write(data)
                        sys.stdout.buffer.flush()


if __name__ == '__main__':
    serve(sys.argv[1])
