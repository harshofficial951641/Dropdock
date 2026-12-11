"""One local JSON-lines channel. Only the desktop process writes decisions."""
import json, os, queue, re, runpy, signal, subprocess as sp, sys, threading, time
from pathlib import Path

core = runpy.run_path(str(Path(__file__).with_name("transfer")))
root = core["ROOT"]
root.mkdir(mode=0o700, parents=True, exist_ok=True)
name = os.environ.get("DROPDOCK_NAME", "Windows PC")
commands = queue.Queue()


def emit(kind, data=None):
    print(json.dumps(dict(kind=kind, data=data)), flush=True)


def reader():
    try:
        for line in sys.stdin:
            commands.put(json.loads(line))
    finally:
        commands.put({"kind": "stop"})


def monitor(proc):
    buf, offer = bytearray(), []
    while b := proc.stderr.read(1):
        buf.extend(b)
        if buf.endswith(b"accept? [y/N] "):
            commands.put(dict(kind="offer", data=offer, at=time.monotonic(), owner=proc))
            buf.clear()
            offer = []
        elif b == b"\n":
            line = buf.decode(errors="replace").rstrip()
            buf.clear()
            if line.startswith("receiving as "):
                emit("ready")
            elif line.startswith("transfer failed:"):
                emit("failed")
            elif line.endswith(" wants to send:"):
                offer = [line[:240]]
            elif offer and line.startswith("  ") and len(offer) < 8:
                offer.append(line[:240])
        elif len(buf) > 8192:
            buf.clear()


def save_files(proc):
    for line in proc.stdout:
        path = Path(line.decode(errors="replace").rstrip("\n"))
        if path.parent == root:
            try:
                core["save"](path)
                emit("saved")
            except Exception:
                emit("retained")


def receive():
    p = sp.Popen(["owly", "receive", "--name", name, "--dir", str(root)],
                 stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE, bufsize=0)
    for fn in (monitor, save_files):
        threading.Thread(target=fn, args=(p,), daemon=True).start()
    return p


def send(paths):
    files = []
    for item in paths:
        if not re.match(r"^[A-Za-z]:[\\/]", item):
            raise ValueError()
        file = Path(sp.check_output(["wslpath", "-u", item], text=True).rstrip("\n"))
        if not file.is_file():
            raise ValueError()
        files.append(str(file))
    if not files:
        raise ValueError()
    with sp.Popen([str(core["APP"] / "Bluetooth.exe")], stdin=sp.PIPE, text=True) as bt:
        try:
            listing = core["tx"](["owly", "browse", "--name", name, "--seconds", "18"], bt, True)
            peers = {}
            for line in listing.splitlines():
                m = re.match(r'^(?:[a-fA-F0-9]{12}|(?:[a-fA-F0-9]{2}:){5}[a-fA-F0-9]{2})\s+"([^"\\\x00-\x1f]+)"', line)
                if m:
                    peers[m[1]] = peers.get(m[1], 0) + 1
            choices = [key for key, count in peers.items() if count == 1 and not key.startswith("-")]
            emit("devices", choices)
            if not choices:
                return False
            until = time.monotonic() + 45
            while time.monotonic() < until:
                try:
                    msg = commands.get(timeout=1)
                except queue.Empty:
                    continue
                if msg["kind"] == "stop":
                    return True
                if msg["kind"] == "cancel":
                    return False
                if msg["kind"] == "choose" and msg["data"] in choices:
                    emit("sending")
                    code = core["tx"](["owly", "send", "--name", name, "--to", msg["data"],
                                       "--seconds", "45", "--", *files], bt)
                    emit("failed" if code else "sent")
                    return False
            emit("expired")
        finally:
            bt.stdin.close()


def main():
    threading.Thread(target=reader, daemon=True).start()
    p = receive()
    pending = None
    try:
        while p.poll() is None and Path("/sys/class/net/awdl0").exists():
            if pending and time.monotonic() > pending + 12:
                if time.monotonic() < pending + 13:
                    p.stdin.write(b"n\n")
                pending = None
                emit("expired")
            try:
                msg = commands.get(timeout=0.2)
            except queue.Empty:
                continue
            kind = msg["kind"]
            if kind == "stop":
                return
            if kind == "offer" and msg["owner"] is p:
                pending = msg["at"]
                emit("offer", [pending, "\n".join(msg["data"]) or "Incoming AirDrop"])
            elif kind == "answer" and pending and msg["data"][0] == pending:
                if time.monotonic() < pending + 12:
                    p.stdin.write(b"y\n" if msg["data"][1] is True else b"n\n")
                pending = None
            elif kind == "send" and not pending:
                p.send_signal(signal.SIGINT)
                p.wait(timeout=6)
                try:
                    if send(msg["data"]):
                        return
                except Exception:
                    emit("failed")
                p = receive()
        raise RuntimeError("Receiver disconnected")
    finally:
        if p.poll() is None:
            p.send_signal(signal.SIGINT)
            p.wait()


if __name__ == "__main__":
    main()
