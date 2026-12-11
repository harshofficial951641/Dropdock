import { randomUUID } from "node:crypto";
import { join, parse } from "node:path";
import fs from "node:fs/promises";

export function safeName(input: unknown) {
  if (
    typeof input !== "string" ||
    !input.trim() ||
    input.length > 180 ||
    /[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]|[. ]$|^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)/i.test(
      input,
    ) ||
    input.endsWith(".partial")
  )
    throw Error("Unsupported file name");
  return input;
}
// Files stay invisible to Library until all advertised bytes are written.
export class Incoming {
  private pending?: {
    tmp: string;
    name: string;
    remaining: number;
    fd: fs.FileHandle;
  };
  private count = 0;
  constructor(private folder: string) {}
  get active() {
    return !!this.pending;
  }
  async begin(text: string) {
    const { name, size } = JSON.parse(text);
    if (
      this.active ||
      ++this.count > 100 ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > 32 * 1024 ** 3
    )
      throw Error("Invalid transfer");
    const file = safeName(name);
    const space = await fs.statfs(this.folder);
    if (space.bavail * space.bsize < size + 128 * 1024 ** 2)
      throw Error("Insufficient space");
    const tmp = join(this.folder, randomUUID() + ".partial");
    const fd = await fs.open(tmp, "wx");
    this.pending = { tmp, name: file, remaining: size, fd };
  }
  async chunk(buf: Buffer) {
    const p = this.pending;
    if (!p || buf.length > 1024 ** 2 || buf.length > p.remaining)
      throw Error("Invalid chunk");
    await p.fd.writeFile(buf);
    p.remaining -= buf.length;
  }
  async finish() {
    const p = this.pending;
    if (!p || p.remaining !== 0) throw Error("Incomplete");
    await p.fd.sync();
    await p.fd.close();
    await fs.writeFile(
      p.tmp + ":Zone.Identifier",
      "[ZoneTransfer]\r\nZoneId=3\r\n",
    );
    const { name, ext } = parse(p.name);
    for (let i = 0; i < 1000; i++) {
      const dest = join(this.folder, i ? name + " (" + i + ")" + ext : p.name);
      try {
        await fs.link(p.tmp, dest);
      } catch (e: any) {
        if (e.code === "EEXIST") continue;
        throw e;
      }
      await fs.unlink(p.tmp);
      this.pending = undefined;
      return dest;
    }
    throw Error("Name conflict");
  }
  async abort() {
    const p = this.pending;
    this.pending = undefined;
    if (p) {
      await p.fd.close().catch(() => {});
      await fs.rm(p.tmp, { force: true }).catch(() => {});
    }
  }
}
