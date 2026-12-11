import {
  app,
  safeStorage,
  screen,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray,
  Notification,
} from "electron";
import {
  spawn,
  execFile,
  ChildProcessWithoutNullStreams,
} from "node:child_process";
import { promisify } from "node:util";
import { join, resolve } from "node:path";
import fs from "node:fs";
import { createInterface } from "node:readline";
import { startFlick } from "./server";
const exec = promisify(execFile);
const folder = join(app.getPath("home"), "Downloads", "AirDrop"),
  home = resolve(__dirname, ".."),
  win = join(home, "windows");
const pairPath = join(app.getPath("userData"), "flick.dat");
let pairing = false;
const cfg = join(app.getPath("userData"), "settings.json");
let settings: { name?: string; active?: boolean } = {};
try {
  settings = JSON.parse(fs.readFileSync(cfg, "utf8"));
} catch {}
const s: State = {
  active: settings.active ?? false,
  name: settings.name || "Windows PC",
  startup: false,
  busy: false,
  status: "Starting",
  notice: "",
  connected: false,
  items: [],
};
let window: BrowserWindow,
  tray: Tray,
  child: ChildProcessWithoutNullStreams | undefined,
  ending = false,
  starting = false,
  stopping = false,
  quitting = false,
  files: string[] | undefined,
  retry: NodeJS.Timeout | undefined,
  noticeTimer: NodeJS.Timeout,
  closeFlick: (() => void) | undefined;
const login = {
  path: process.execPath,
  args: app.isPackaged ? ["--tray"] : [home, "--tray"],
};
let overlay: BrowserWindow, clearOverlay: NodeJS.Timeout;
async function arrival(url: string, p: number, label: string) {
  if (!overlay || overlay.isDestroyed()) {
    overlay = new BrowserWindow({
      ...screen.getPrimaryDisplay().bounds,
      frame: false,
      transparent: true,
      show: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      resizable: false,
      webPreferences: {
        preload: join(__dirname, "preload.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    overlay.setIgnoreMouseEvents(true);
    overlay.setAlwaysOnTop(true, "floating");
    await overlay.loadFile(join(home, "desktop/arrival.html"));
  }
  if (url) {
    overlay.setBounds(screen.getPrimaryDisplay().bounds);
  }
  if (p > 0 && p <= 1 && !overlay.isVisible()) overlay.showInactive();
  if (p === 2) {
    const display = screen.getPrimaryDisplay(),
      bounds = window.getBounds();
    const destination =
      window.isVisible() && !window.isMinimized()
        ? [
            (bounds.x - display.bounds.x + bounds.width * 0.14) /
              display.bounds.width,
            (bounds.y - display.bounds.y + bounds.height * 0.51) /
              display.bounds.height,
          ]
        : [0.94, 0.99];
    label = JSON.stringify(destination);
  }
  overlay.webContents.send("flick", url, p, label);
  clearTimeout(clearOverlay);
  clearOverlay = setTimeout(() => overlay.hide(), 46000);
}
function show() {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
function publish() {
  if (!window?.isDestroyed()) window.webContents.send("state", s);
  tray?.setToolTip("Dropdock · " + s.status);
}
function notice(msg: string, ms = 7000) {
  clearTimeout(noticeTimer);
  s.notice = msg;
  publish();
  if (ms)
    noticeTimer = setTimeout(() => {
      s.notice = "";
      publish();
    }, ms);
}
function send(kind: string, data?: unknown) {
  if (child?.stdin.writable)
    child.stdin.write(JSON.stringify({ kind, data }) + "\n");
}
async function scan() {
  const names = await fs.promises.readdir(folder, { withFileTypes: true });
  const items: Item[] = [];
  for (const entry of names) {
    if (
      (!entry.isFile() && !entry.isDirectory()) ||
      entry.name.endsWith(".partial")
    )
      continue;
    try {
      const st = await fs.promises.lstat(join(folder, entry.name));
      if (!st.isSymbolicLink())
        items.push({ name: entry.name, time: st.birthtimeMs, size: st.size });
    } catch {}
  }
  s.items = items.sort((a, b) => b.time - a.time);
  publish();
}
const has = (name: string) => s.items.some((x) => x.name === name);
async function preview(name: string, small: boolean) {
  if (
    !has(name) ||
    !/\.(png|jpe?g|bmp|webp|gif|heic|heif|avif|mp4|mov|m4v|webm)$/i.test(name)
  )
    return "";
  try {
    let f = join(folder, name),
      st = await fs.promises.lstat(f);
    if (!st.isFile() || st.size > 50000000) return "";
    const width = small ? 380 : 1400;
    const img = await nativeImage.createThumbnailFromPath(f, {
      width,
      height: width,
    });
    return img.isEmpty() ? "" : img.toDataURL();
  } catch {
    return "";
  }
}
function update(kind: string, data: any) {
  switch (kind) {
    case "ready":
      s.status = "AirDrop ready";
      s.busy = false;
      if (files) {
        const selected = files;
        files = undefined;
        transmit(selected);
      } else if (!s.active) stop();
      break;
    case "offer":
      s.offer = data;
      s.busy = true;
      window.showInactive();
      window.flashFrame(true);
      break;
    case "saved":
      s.busy = false;
      notice("Saved to Downloads / AirDrop");
      void scan();
      if (!window.isVisible())
        new Notification({
          title: "Dropdock",
          body: "AirDrop saved to Downloads / AirDrop",
        }).show();
      break;
    case "retained":
      s.busy = false;
      notice("Copy failed. File retained in the Ubuntu inbox.", 0);
      break;
    case "failed":
    case "expired":
      s.offer = undefined;
      s.devices = undefined;
      s.busy = false;
      notice(
        kind === "expired"
          ? "Request timed out. Try again."
          : "Transfer failed. Bring both devices closer and try again.",
      );
      break;
    case "devices":
      s.devices = data.length ? data : undefined;
      if (data.length) notice("");
      else
        notice(
          "No unique device found. Set AirDrop to Everyone for 10 Minutes and retry.",
        );
      break;
    case "sending":
      notice("Sending… Accept on your Apple device.", 0);
      break;
    case "sent":
      notice("Sent via AirDrop");
      break;
  }
  publish();
}
function transmit(paths: string[]) {
  s.busy = true;
  s.status = "Looking nearby";
  notice(
    "Searching for 18 seconds. Set AirDrop to Everyone for 10 Minutes.",
    0,
  );
  send("send", paths);
}
async function radio(action: string) {
  return exec(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(win, "AirDrop.ps1"),
    ],
    {
      windowsHide: true,
      env: { ...process.env, DROPDOCK_ACTION: action },
      timeout: 110000,
    },
  );
}
async function finish(failed: boolean) {
  if (ending) return;
  ending = true;
  child = undefined;
  starting = false;
  s.busy = true;
  s.status = "Releasing radio";
  s.offer = undefined;
  s.devices = undefined;
  publish();
  try {
    await radio("release");
  } catch {
    notice("Check the USB adapter before restarting.");
  }
  ending = false;
  stopping = false;
  s.busy = false;
  if (quitting) {
    app.exit();
    return;
  }
  s.status = s.active ? "Reconnecting" : "AirDrop off";
  publish();
  if (s.active || files) retry = setTimeout(start, failed ? 30000 : 500);
}
function stop() {
  clearTimeout(retry);
  files = undefined;
  if (ending) return;
  if (starting || child) {
    stopping = true;
    s.status = "Stopping";
    s.busy = true;
    send("stop");
    publish();
  } else if (quitting) app.exit();
  else {
    s.status = "AirDrop off";
    publish();
  }
}
async function start() {
  if (starting || ending || child || quitting) return;
  clearTimeout(retry);
  starting = true;
  s.busy = true;
  s.status = "Starting radio";
  publish();
  try {
    await radio("prepare");
    if (stopping) {
      void finish(false);
      return;
    }
    const args = ["-d", "Ubuntu-24.04", "--exec"];
    const script = (
      await exec(
        "wsl.exe",
        [...args, "wslpath", "-a", join(home, "wsl", "desktop.py")],
        { windowsHide: true },
      )
    ).stdout.trim();
    const p = spawn("wsl.exe", [...args, "python3", "-u", script], {
      windowsHide: true,
      env: {
        ...process.env,
        DROPDOCK_HOME: win,
        DROPDOCK_NAME: s.name,
        WSLENV: "DROPDOCK_HOME/p:DROPDOCK_NAME:" + (process.env.WSLENV || ""),
      },
    });
    child = p;
    starting = false;
    p.stdin.on("error", () => {});
    p.stderr.resume();
    createInterface({ input: p.stdout }).on("line", (line) => {
      if (!line.startsWith("{")) return;
      try {
        const event = JSON.parse(line);
        update(event.kind, event.data);
      } catch {}
    });
    p.on("error", () => notice("Could not start Ubuntu"));
    p.on("close", () => {
      if (!stopping)
        notice("Receiver disconnected. Check the T2U Nano.", 20000);
      void finish(!stopping);
    });
    if (stopping) send("stop");
  } catch (e: any) {
    starting = false;
    files = undefined;
    s.status = "Radio unavailable";
    s.busy = false;
    notice(
      e.stdout?.match(/ERROR (.+)/)?.[1] ||
        "Check Ubuntu, Owly and the USB adapter.",
      25000,
    );
    if (stopping) stop();
    else if (s.active) retry = setTimeout(start, 30000);
  }
}
function quit() {
  quitting = true;
  closeFlick?.();
  window.hide();
  stop();
}
async function action(a: Action, v: any) {
  switch (a) {
    case "refresh":
      publish();
      break;
    case "min":
      window.minimize();
      break;
    case "max":
      window.isMaximized() ? window.unmaximize() : window.maximize();
      break;
    case "close":
      window.hide();
      break;
    case "exit":
      quit();
      break;
    case "folder":
      await shell.openPath(folder);
      break;
    case "reveal":
      if (has(v)) shell.showItemInFolder(join(folder, v));
      break;
    case "startup":
      app.setLoginItemSettings({ ...login, openAtLogin: v === true });
      s.startup = app.getLoginItemSettings(login).openAtLogin;
      publish();
      break;
    case "toggle":
      s.active = v === true;
      fs.writeFileSync(cfg, JSON.stringify({ active: s.active, name: s.name }));
      s.active ? void start() : stop();
      publish();
      break;
    case "send": {
      if (s.busy) return;
      const result = await dialog.showOpenDialog(window, {
        title: "Send via AirDrop",
        properties: ["openFile", "multiSelections"],
      });
      if (result.canceled || s.busy) return;
      if (child) transmit(result.filePaths);
      else {
        files = result.filePaths;
        void start();
      }
      break;
    }
    case "answer":
      if (s.offer && v[0] === s.offer[0]) {
        send("answer", v);
        s.offer = undefined;
        window.flashFrame(false);
        s.busy = !!v[1];
        notice(v[1] ? "Receiving…" : "Declined", v[1] ? 45000 : 2500);
      }
      break;
    case "choose":
    case "cancel":
      if (s.devices && (a === "cancel" || s.devices.includes(v))) {
        send(a, v);
        s.devices = undefined;
        publish();
      }
      break;
    case "pair":
      if (!closeFlick && !pairing) {
        pairing = true;
        try {
          let identity;
          try {
            identity = JSON.parse(
              safeStorage.decryptString(fs.readFileSync(pairPath)),
            );
          } catch {}
          await arrival("", 0, "");
          const link = await startFlick(
            folder,
            s.name,
            (url, p, name) => {
              void arrival(url, p, name);
            },
            (connected) => {
              s.connected = connected;
              publish();
            },
            () => {
              void scan();
              void arrival("", 2, "");
              notice("Saved in Library");
            },
            false,
            identity,
          );
          if (!identity && safeStorage.isEncryptionAvailable()) {
            try {
              fs.writeFileSync(
                pairPath,
                safeStorage.encryptString(JSON.stringify(link.identity)),
              );
            } catch {
              notice("Flick will need pairing again at next launch.");
            }
          }
          s.qr = link.qr;
          closeFlick = link.close;
          publish();
        } finally {
          pairing = false;
        }
      }
      break;
    case "unpair":
      fs.rmSync(pairPath, { force: true });
      closeFlick?.();
      closeFlick = undefined;
      s.qr = undefined;
      s.connected = false;
      publish();
      break;
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => window && show());
  app.whenReady().then(() => {
    app.setAppUserModelId("Dropdock");
    fs.mkdirSync(folder, { recursive: true });
    window = new BrowserWindow({
      icon: join(home, "desktop/assets/dropdock.ico"),
      width: 990,
      height: 810,
      minWidth: 680,
      minHeight: 560,
      frame: false,
      show: false,
      backgroundColor: "#090909",
      webPreferences: {
        preload: join(__dirname, "preload.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window.setIcon(join(home, "desktop/assets/dropdock.ico"));
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (e) => e.preventDefault());
    window.on("close", (e) => {
      if (!quitting) {
        e.preventDefault();
        window.hide();
      }
    });
    app.on("before-quit", (e) => {
      if (!quitting) {
        e.preventDefault();
        quit();
      }
    });
    tray = new Tray(join(home, "desktop/assets/tray.png"));
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open Dropdock", click: show },
        { label: "Received files", click: () => void shell.openPath(folder) },
        { type: "separator" },
        { label: "Quit Dropdock", click: quit },
      ]),
    );
    tray.on("click", show);
    s.startup = app.getLoginItemSettings(login).openAtLogin;
    ipcMain.on("action", (e, a, v) => {
      if (a === "arrived" && e.sender === overlay?.webContents) {
        overlay.hide();
        return;
      }
      if (e.sender === window.webContents)
        action(a, v).catch(() => {
          notice("Could not complete that action. Check the local connection.");
          dialog.showErrorBox(
            "Dropdock",
            "Check your Ethernet or Wi-Fi connection and try again.",
          );
        });
    });
    ipcMain.handle("preview", (_, name, small) => preview(name, small));
    void window.loadFile(join(home, "desktop/index.html"));
    if (!process.argv.includes("--tray"))
      window.once("ready-to-show", () => window.showInactive());
    let debounce: NodeJS.Timeout;
    fs.watch(folder, () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => void scan(), 300);
    });
    void scan();
    if (fs.existsSync(pairPath))
      void action("pair", null).catch(() =>
        notice("Reconnect Flick in Settings."),
      );
    if (s.active) void start();
    else stop();
  });
}
