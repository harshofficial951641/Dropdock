const el = <T extends HTMLElement = HTMLElement>(s: string) =>
  document.querySelector<T>(s)!;
const api = window.dock,
  prefs = el<HTMLDialogElement>("#prefs"),
  requestBox = el<HTMLDialogElement>("#request"),
  strip = el("#strip");
let state: State,
  version = "",
  dialogKey = "",
  filter = "all";
function raster() {
  const grain = document.createElement("canvas");
  grain.width = grain.height = 180;
  const pen = grain.getContext("2d")!;
  let seed = 1506;
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (let i = 0; i < 32000; i++) {
    pen.fillStyle = rand() < 0.5 ? "#4028000a" : "#ffffff35";
    pen.fillRect(rand() * 180, rand() * 180, 1, 1);
  }
  document.body.style.setProperty("--grain", "url(" + grain.toDataURL() + ")");
}
raster();
function kind(name: string) {
  return name.includes(".")
    ? name.split(".").pop()!.slice(0, 7).toUpperCase()
    : "FILE";
}
function category(name: string) {
  if (/\.(jpg|jpeg|png|heic|heif|gif|webp|bmp|avif)$/i.test(name))
    return "photos";
  if (/\.(mp4|m4v|mov|webm|avi|mkv)$/i.test(name)) return "videos";
  return "other";
}
function film(all: Item[]) {
  observer.disconnect();
  const items = all.filter(
    (i) => filter === "all" || category(i.name) === filter,
  );
  el("#count").textContent =
    items.length + " " + (items.length === 1 ? "file" : "files");
  strip.replaceChildren();
  if (!items.length) {
    const line = document.createElement("p");
    line.textContent = all.length
      ? "No " + (filter === "other" ? "other files" : filter) + " yet"
      : "Share via AirDrop to " + state.name + " to get started.";
    strip.append(line);
  }
  let day = "";
  for (const item of items) {
    const date = new Date(item.time);
    const label = date.toLocaleDateString(undefined, {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
    if (day !== label) {
      day = label;
      let title = document.createElement("h2");
      title.textContent = day;
      strip.append(title);
    }
    const b = document.createElement("button"),
      icon = document.createElement("strong"),
      text = document.createElement("span"),
      meta = document.createElement("small");
    text.textContent = item.name;
    icon.textContent = kind(item.name);
    meta.textContent =
      date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
      "   /   " +
      (item.size >= 1048576
        ? (item.size / 1048576).toFixed(1) + " MB"
        : Math.ceil(item.size / 1024) + " KB");
    b.title = item.name + " — Show in folder";
    b.setAttribute("aria-label", "Show " + item.name + " in folder");
    b.append(
      document.createElement("i"),
      icon,
      document.createElement("i"),
      text,
      meta,
    );
    b.onclick = () => api.act("reveal", item.name);
    strip.append(b);
    observer.observe(b);
  }
}
const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        const b = entry.target;
        observer.unobserve(b);
        api.preview(b.querySelector("span")!.textContent!, true).then((url) => {
          if (url && b.isConnected) {
            const img = new Image();
            img.alt = "";
            img.src = url;
            b.querySelector("strong")!.replaceWith(img);
          }
        });
      }
  },
  { root: strip },
);
const filters = document.querySelectorAll<HTMLButtonElement>("[data-filter]");
filters.forEach(
  (button) =>
    (button.onclick = () => {
      filter = button.dataset.filter!;
      filters.forEach((b) =>
        b.setAttribute("aria-pressed", String(b === button)),
      );
      strip.scrollTop = 0;
      film(state.items);
    }),
);
function promptUser(s: State) {
  const key = JSON.stringify([s.offer, s.devices]);
  if (key === dialogKey) return;
  dialogKey = key;
  requestBox.close();
  if (!s.offer && !s.devices?.length) return;
  el("#prompt").textContent = s.offer ? "Incoming AirDrop" : "Send to";
  el("#detail").textContent =
    s.offer?.[1] || "Choose your nearby Apple device.";
  const actions = el("#actions");
  actions.replaceChildren();
  function choice(label: string, fn: () => void) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = () => {
      requestBox.close();
      fn();
    };
    actions.append(b);
  }
  const decline = () =>
    s.offer ? api.act("answer", [s.offer[0], false]) : api.act("cancel");
  requestBox.oncancel = decline;
  choice(s.offer ? "Decline" : "Cancel", decline);
  if (s.offer) choice("Accept", () => api.act("answer", [s.offer![0], true]));
  else
    for (const peer of s.devices!) choice(peer, () => api.act("choose", peer));
  requestBox.showModal();
}
api.on((s) => {
  if (s.connected && !state?.connected) prefs.close();
  state = s;
  el("#status").textContent = s.connected ? "iPhone connected" : s.status;
  el("#notice").textContent = s.notice;

  el<HTMLButtonElement>("#send").disabled = s.busy;
  el<HTMLInputElement>("#startup").checked = s.startup;
  el<HTMLInputElement>("#active").checked = s.active;
  el("#radio").textContent = s.active
    ? "Visible as " +
      s.name +
      " when ready. Each file transfer needs your approval."
    : "Receiving is off. Sending still works.";
  el("#pair").textContent = s.qr
    ? "Disconnect Flick"
    : "Connect iPhone for Flick ↗";
  el("#pairing").hidden = !s.qr || s.connected;
  if (s.qr) el<HTMLImageElement>("#qr").src = s.qr;
  else el("#qr").removeAttribute("src");
  const updated = JSON.stringify(s.items);
  if (updated !== version) {
    version = updated;
    observer.disconnect();
    film(s.items);
  }
  promptUser(s);
});
el("#settings").onclick = () => prefs.showModal();
el("#startup").onchange = () => api.act("startup", !state.startup);
el("#active").onchange = () => api.act("toggle", !state.active);
el("#pair").onclick = () => api.act(state.qr ? "unpair" : "pair");
document
  .querySelectorAll<HTMLElement>("[data-do]")
  .forEach((b) => (b.onclick = () => api.act(b.dataset.do as Action)));
api.act("refresh");
