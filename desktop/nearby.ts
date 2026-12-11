import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { connect, Socket } from "node:net";
import { createInterface } from "node:readline";
import { join } from "node:path";

// TLS and pairing terminate in the same server as Ethernet. WSL never sees plaintext.
export function nearby(ip: string, port: number, pin: string) {
  let running = true,
    process: ChildProcessWithoutNullStreams | undefined,
    socket: Socket | undefined;
  let timer: NodeJS.Timeout;
  function launch() {
    if (!running) return;
    const p = spawn(
      "wsl.exe",
      [
        "-d",
        "Ubuntu-24.04",
        "--exec",
        "python3",
        "-u",
        "wsl/nearby.py",
        "dd-" + pin.slice(0, 12),
      ],
      { cwd: join(__dirname, ".."), windowsHide: true },
    );
    process = p;
    p.on("error", () => {});
    p.stdin.on("error", () => {});
    createInterface({ input: p.stderr }).on("line", (line) => {
      if (line !== "OPEN" || !running) return;
      const link = connect(port, ip);
      socket = link;
      link.setNoDelay();
      link.on("error", () => link.destroy());
      link.on("close", () => p.stdin.end());
      link.pipe(p.stdin);
      p.stdout.pipe(link);
    });
    p.on("close", () => {
      socket?.destroy();
      if (running) timer = setTimeout(launch, 6500);
    });
  }
  launch();
  return () => {
    running = false;
    clearTimeout(timer);
    socket?.destroy();
    process?.stdin.end();
  };
}
