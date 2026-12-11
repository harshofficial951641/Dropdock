const test = require("node:test");
const assert = require("node:assert/strict");
const { startFlick, fileType } = require("../dist/server");
const { once } = require("node:events");
const { WebSocket } = require("ws");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
test("disallows non-images", () =>
  assert.equal(fileType(Buffer.alloc(15)), undefined));
test("pinned session, rejection, cancel, preview, drag and save", async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "dropdock-test-"));
  let events = [],
    count = 0;
  const server = await startFlick(
    folder,
    "Test",
    (url, p) => events.push(p),
    () => {},
    () => count++,
    true,
  );
  t.after(async () => {
    server.close();
    await fs.rm(folder, { recursive: true, force: true });
  });
  const query = new URL(server.testLink).searchParams;
  const url = "wss://127.0.0.1:" + query.get("port");
  const no = new WebSocket(url, { rejectUnauthorized: false });
  const [err] = await once(no, "error");
  assert.match(err.message, /401/);
  const connect = async () => {
    const w = new WebSocket(url, {
      rejectUnauthorized: false,
      headers: { Authorization: "Bearer " + query.get("token") },
    });
    await once(w, "open");
    assert.equal(
      w._socket
        .getPeerCertificate()
        .fingerprint256.replaceAll(":", "")
        .toLowerCase(),
      query.get("pin"),
    );
    return w;
  };
  const w = await connect();
  const jpeg = Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(128)]);
  w.send(jpeg);
  await once(w, "message");
  w.send("0.32");
  w.send("cancel");
  w.send(jpeg);
  await once(w, "message");
  assert.deepEqual(await fs.readdir(folder), []);
  w.send("0.6");
  w.send("commit");
  w.send(jpeg);
  assert.equal((await once(w, "message"))[0].toString(), "saved");
  assert.equal(count, 1);
  assert.deepEqual(events, [0, 0.32, -1, 0, 0.6, 1]);
  const files = await fs.readdir(folder);
  assert.equal(files.length, 1);
  assert.deepEqual(await fs.readFile(path.join(folder, files[0])), jpeg);
  w.close();
});
const { Incoming, safeName } = require("../dist/incoming");
test("unsafe names are rejected", () => {
  for (const bad of [
    "..",
    "CON.txt",
    "NUL",
    "a:b",
    "z/../../test",
    "r\\x",
    "image.partial",
    "a.",
    "a\u202egnp.exe",
  ])
    assert.throws(() => safeName(bad));
});
test("interrupted downloads are discarded, duplicates never overwrite", async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "dd-in-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const incoming = new Incoming(folder);
  const head = JSON.stringify({ name: "notes.txt", size: 6 });
  await incoming.begin(head);
  await incoming.chunk(Buffer.from("abc"));
  await assert.rejects(incoming.finish());
  await incoming.abort();
  assert.deepEqual(await fs.readdir(folder), []);
  for (const [a, b] of [
    ["abc", "xyz"],
    ["123", "456"],
  ]) {
    await incoming.begin(head);
    await incoming.chunk(Buffer.from(a));
    await incoming.chunk(Buffer.from(b));
    const disk = await incoming.finish();
    assert.equal(await fs.readFile(disk, "utf8"), a + b);
    assert.match(
      await fs.readFile(disk + ":Zone.Identifier", "utf8"),
      /ZoneId=3/,
    );
  }
  assert.deepEqual((await fs.readdir(folder)).sort(), [
    "notes (1).txt",
    "notes.txt",
  ]);
});
test("chunked WebSocket transfer preserves video bytes", async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "dd-stream-"));
  const server = await startFlick(
    folder,
    "Test",
    () => {},
    () => {},
    () => {},
    true,
  );
  t.after(async () => {
    server.close();
    await fs.rm(folder, { recursive: true, force: true });
  });
  const q = new URL(server.testLink).searchParams;
  const ws = new WebSocket("wss://127.0.0.1:" + q.get("port"), {
    rejectUnauthorized: false,
    headers: { Authorization: "Bearer " + q.get("token") },
  });
  await once(ws, "open");
  const ack = async (value, expected) => {
    ws.send(value);
    assert.equal((await once(ws, "message"))[0].toString(), expected);
  };
  const data = Buffer.alloc(524288, 93);
  await ack(
    Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(18)]),
    "ready",
  );
  ws.send("commit");
  await ack(
    JSON.stringify({ name: "movie.mov", size: data.length * 3 }),
    "next",
  );
  for (let i = 0; i < 3; i++) await ack(data, "next");
  await ack("end", "saved");
  assert.deepEqual(
    await fs.readFile(path.join(folder, "movie.mov")),
    Buffer.concat([data, data, data]),
  );
  ws.close();
});
