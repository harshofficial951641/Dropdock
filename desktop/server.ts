import { nearby } from "./nearby";
import { Incoming } from "./incoming";
import { networkInterfaces } from "node:os";
import { createServer } from "node:https";
import { randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import fs from "node:fs/promises";
import { WebSocketServer } from "ws";
import QRCode from "qrcode";

export function fileType(bytes: Buffer) {
  if (bytes.length < 12) return;
  if (bytes.readUIntBE(0, 3) === 0xffd8ff) return "jpg";
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "png";
  if (/^ftyp(heic|heix|mif1|hevc|hevx)/.test(bytes.toString("ascii", 4, 12)))
    return "heic";
}
export async function savePhoto(folder: string, bytes: Buffer) {
  const ext = fileType(bytes);
  if (!ext) throw Error("Unsupported photo");
  const path = join(folder, "Flick-" + randomUUID() + "." + ext);
  const tmp = path + ".partial";
  await fs.writeFile(tmp, bytes, { flag: "wx" });
  try {
    await fs.writeFile(
      tmp + ":Zone.Identifier",
      "[ZoneTransfer]\r\nZoneId=3\r\n",
    );
    await fs.rename(tmp, path);
  } finally {
    await fs.rm(tmp, { force: true });
  }
  return path;
}
export async function startFlick(
  folder: string,
  name: string,
  move: (url: string, p: number, name: string) => void,
  connected: (b: boolean) => void,
  saved: () => void,
  localTest = false,
  identity?: { pem: string; secret: string },
) {
  const ip = localTest
    ? "127.0.0.1"
    : (Object.entries(networkInterfaces())
        .filter(([key]) => /^(Ethernet|Wi-Fi)( \d+)?$/i.test(key))
        .flatMap(([, addresses]) => addresses || [])
        .find(
          (a) =>
            a.family === "IPv4" &&
            /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
        )?.address ?? "127.0.0.1");
  if (!ip) throw Error("No private network");
  const { stdout } = identity
    ? { stdout: identity.pem }
    : await promisify(execFile)(
        "wsl.exe",
        [
          "-d",
          "Ubuntu-24.04",
          "--exec",
          "openssl",
          "req",
          "-x509",
          "-newkey",
          "ec",
          "-pkeyopt",
          "ec_paramgen_curve:prime256v1",
          "-nodes",
          "-keyout",
          "-",
          "-days",
          "365",
          "-subj",
          "/CN=Dropdock",
        ],
        { windowsHide: true },
      );
  const cert = stdout.slice(stdout.indexOf("-----BEGIN CERTIFICATE"));
  const key = stdout.slice(0, stdout.indexOf("-----BEGIN CERTIFICATE"));
  const pin = new X509Certificate(cert).fingerprint256
    .replaceAll(":", "")
    .toLowerCase();
  const secret = identity?.secret ?? randomBytes(32).toString("hex");
  const server = createServer(
    { cert, key, minVersion: "TLSv1.2" },
    (_, res) => {
      res.writeHead(404);
      res.end();
    },
  );
  server.maxConnections = 5;
  const wss = new WebSocketServer({
    server,
    maxPayload: 32 * 1024 * 1024,
    perMessageDeflate: false,
    verifyClient: ({ req }: { req: import("node:http").IncomingMessage }) =>
      !req.headers.origin &&
      req.headers.authorization === "Bearer " + secret &&
      !wss.clients.size,
  });
  wss.on("connection", (socket) => {
    connected(true);
    const upload = new Incoming(folder);
    let preview = false,
      committed = false,
      writing = false;
    const reset = () => {
      preview = false;
      committed = false;
      move("", -1, "");
    };
    const timeout = setTimeout(() => socket.terminate(), 180000);
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      clearTimeout(timeout);
      if (!writing) void upload.abort();
      if (preview && !writing) reset();
      connected(false);
    });
    socket.on("message", async (raw, binary) => {
      try {
        const bytes = raw as Buffer;
        if (writing) throw Error();
        timeout.refresh();
        if (upload.active) {
          writing = true;
          try {
            if (binary) {
              await upload.chunk(bytes);
              socket.send("next");
              return;
            }
            if (bytes.toString() !== "end") throw Error();
            await upload.finish();
            saved();
            socket.send("saved");
            return;
          } finally {
            writing = false;
            if (socket.readyState !== 1) await upload.abort();
          }
        }
        if (
          !binary &&
          bytes.length < 1024 &&
          bytes.toString().startsWith("{")
        ) {
          if (preview && !committed) throw Error();
          writing = true;
          try {
            await upload.begin(bytes.toString());
            socket.send("next");
            return;
          } finally {
            writing = false;
            committed = false;
            preview = false;
            if (socket.readyState !== 1) await upload.abort();
          }
        }
        if (binary) {
          if (!preview && bytes.length < 512000 && fileType(bytes) === "jpg") {
            preview = true;
            move(
              "data:image/jpeg;base64," + bytes.toString("base64"),
              0,
              "Flick",
            );
            socket.send("ready");
            return;
          }
          if (!committed) throw Error();
          writing = true;
          await savePhoto(folder, bytes);
          saved();
          preview = false;
          committed = false;
          writing = false;
          socket.send("saved");
          return;
        }
        if (!preview || bytes.length > 32) throw Error();
        const cmd = bytes.toString();
        if (cmd === "cancel") {
          reset();
          return;
        }
        if (cmd === "commit") {
          committed = true;
          move("", 1, "");
          return;
        }
        const value = Number(cmd);
        if (!Number.isFinite(value) || value < 0 || value >= 1) throw Error();
        move("", value, "");
      } catch {
        reset();
        await upload.abort();
        socket.close(1008);
      }
    });
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(localTest ? 0 : 48173, ip, ok);
  });
  const port = (server.address() as import("net").AddressInfo).port;
  const stopNearby = localTest ? undefined : nearby(ip, port, pin);
  const link =
    "dropdock://pair?host=" +
    ip +
    "&port=" +
    port +
    "&pin=" +
    pin +
    "&token=" +
    secret +
    "&name=" +
    encodeURIComponent(name);
  const qr = await QRCode.toDataURL(link, { width: 460, margin: 3 });
  return {
    qr,
    identity: { pem: stdout, secret },
    testLink: localTest ? link : undefined,
    close() {
      stopNearby?.();
      wss.clients.forEach((ws) => ws.terminate());
      wss.close();
      server.close();
      server.closeAllConnections();
    },
  };
}
