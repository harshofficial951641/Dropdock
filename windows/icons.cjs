const fs = require("node:fs");
const { Resvg } = require("@resvg/resvg-js");
const mark = fs.readFileSync("desktop/assets/dropdock.svg", "utf8");
const square = mark
  .replace("0 0 80 64", "0 -8 80 80")
  .replace(
    /(<svg[^>]*>)/,
    '$1<rect x="0" y="-8" width="80" height="80" rx="15" fill="#090909"/>',
  );
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const ico = Buffer.alloc(6 + 16 * sizes.length);
ico.writeUInt16LE(1, 2);
ico.writeUInt16LE(sizes.length, 4);
let offset = ico.length;
const images = sizes.map((size, i) => {
  const png = new Resvg(square, { fitTo: { mode: "width", value: size } })
    .render()
    .asPng();
  const start = 6 + 16 * i;
  ico[start] = ico[start + 1] = size % 256;
  ico.writeUInt16LE(1, start + 4);
  ico.writeUInt16LE(32, start + 6);
  ico.writeUInt32LE(png.length, start + 8);
  ico.writeUInt32LE(offset, start + 12);
  offset += png.length;
  if (size === 64) fs.writeFileSync("desktop/assets/tray.png", png);
  return png;
});
fs.writeFileSync(
  "desktop/assets/dropdock.ico",
  Buffer.concat([ico, ...images]),
);
fs.writeFileSync(
  "ios/AppIcon.png",
  new Resvg(square, {
    background: "#090909",
    fitTo: { mode: "width", value: 1024 },
  })
    .render()
    .asPng(),
);
