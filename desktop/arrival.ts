(() => {
  const canvas = document.querySelector("canvas")!,
    ctx = canvas.getContext("2d")!;
  const reduced = matchMedia("(prefers-reduced-motion:reduce)");
  let photo = new Image(),
    target = 0,
    position = 0,
    commit = 0,
    saved = 0,
    abort = 0,
    frame = 0,
    origin = 0,
    start = 0,
    land = [0.5, 0.5];
  let particles = Array.from({ length: 240 }, () => ({
    a: Math.random() * Math.PI * 2,
    s: 0.25 + Math.random() * 0.87,
    w: 1 + Math.random() * 4,
    lag: Math.random() * 0.24,
  }));
  function draw(now: number) {
    const w = innerWidth,
      h = innerHeight,
      dpr = Math.min(2, devicePixelRatio);
    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = w + "px";
      canvas.style.height = h + "px";
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const t = commit ? Math.max(0, (now - commit) / 1000) : 0;
    const landing = saved
      ? Math.min(1, Math.max(0, (now - Math.max(saved, commit + 620)) / 530))
      : 0;
    const fade = abort ? Math.max(0, 1 - (now - abort) / 170) : 1;
    if (fade <= 0 || landing === 1 || now - start > 45000) {
      window.dock.act("arrived");
      return;
    }
    position += (target - position) * 0.29;
    if (!commit && position < 0.002) {
      frame = requestAnimationFrame(draw);
      return;
    }
    const p = commit
      ? origin + (1 - origin) * (1 - Math.exp(-6 * t) * Math.cos(t * 7))
      : position * 0.65;
    const ease = landing * landing * (3 - 2 * landing);
    const x =
      w * (0.5 + (land[0] - 0.5) * ease) +
      Math.sin(landing * Math.PI) * w * 0.11;
    const y =
      h * (1.22 - 0.76 * p + (land[1] - 0.46) * ease) -
      Math.sin(landing * Math.PI) * h * 0.14;
    const scale =
      Math.min(
        (w * 0.47) / Math.max(1, photo.naturalWidth),
        (h * 0.48) / Math.max(1, photo.naturalHeight),
      ) *
      (1 - ease * 0.82);
    const pw = photo.naturalWidth * scale,
      ph = photo.naturalHeight * scale;
    if (!reduced.matches) {
      const light = Math.max(0, Math.min(1, p * 3)) * fade * (1 - ease);
      const background = ctx.createRadialGradient(
        w * 0.5,
        h * 0.83,
        0,
        w * 0.5,
        h * 0.83,
        w * 0.9,
      );
      background.addColorStop(0, "rgba(5,5,5," + 0.55 * light + ")");
      background.addColorStop(1, "rgba(5,5,5," + 0.19 * light + ")");
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w * 0.5, h * 0.96);
      for (let j = 0; j < 4; j++) {
        const phase = commit
          ? (t - j * 0.075) / 0.94
          : position * 0.28 - j * 0.046;
        if (phase < 0 || phase > 1) continue;
        let r = (1 - (1 - phase) ** 2) * Math.hypot(w * 0.56, h);
        ctx.strokeStyle =
          "rgba(247,238,218," + (1 - phase) ** 2 * 0.6 * light + ")";
        ctx.lineWidth = j === 0 ? 2 : 1;
        ctx.setLineDash(j === 1 ? [2, 6] : []);
        ctx.beginPath();
        ctx.ellipse(0, 0, r, r * 0.91, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      for (const pt of particles) {
        const age = commit ? (t - pt.lag) * 1.15 : (position - pt.lag) * 0.72;
        if (age <= 0 || age >= 1) continue;
        const speed = (1 - (1 - age) ** 3) * pt.s;
        ctx.fillStyle = "rgba(248,239,220," + (1 - age) * light + ")";
        const u = w * 0.5 + Math.cos(pt.a) * w * 0.54 * speed,
          v = h - Math.abs(Math.sin(pt.a)) * h * speed + age * age * 85;
        ctx.fillRect(u, v, pt.w, pt.w);
      }
    }
    if (photo.naturalWidth) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, p * 5) * fade * (1 - ease);
      ctx.translate(reduced.matches ? w / 2 : x, reduced.matches ? h / 2 : y);
      ctx.rotate(
        reduced.matches
          ? 0
          : -0.15 * (1 - ease) + Math.sin(landing * Math.PI) * 0.24,
      );
      ctx.shadowBlur = 40;
      ctx.shadowColor = "#0008";
      ctx.shadowOffsetY = 16;
      ctx.fillStyle = "#f1e8d8";
      ctx.fillRect(-pw / 2 - 5, -ph / 2 - 5, pw + 10, ph + 10);
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";
      ctx.drawImage(photo, -pw / 2, -ph / 2, pw, ph);
      ctx.restore();
    }
    frame = requestAnimationFrame(draw);
  }
  window.dock.flick((url, p, label) => {
    if (url) {
      cancelAnimationFrame(frame);
      photo = new Image();
      photo.src = url;
      position = commit = saved = abort = origin = target = 0;
      start = performance.now();
      frame = requestAnimationFrame(draw);
    }
    if (p === 2) {
      saved = performance.now();
      land = JSON.parse(label);
      return;
    }
    if (p < 0) {
      abort = performance.now();
      return;
    }
    if (p >= 1) {
      origin = position * 0.65;
      commit = performance.now();
    } else target = p;
  });
})();
