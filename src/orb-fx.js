// The Spirit Orb: an orb of ancient, living intelligence that hovers beside every Monstar. A glass sphere with a swirling core,
// crackling with electric charge, inside broken rings of light that turn around it in 3D (the back half behind the sphere, the
// front half in front), with sparkling dust. Coloured by the Monstar's element. window.PMOrb.
const COL = { EMBER: ['#ff5a1f', '#ffd27a'], TIDE: ['#2aa8ff', '#bff0ff'], GROVE: ['#3aff8a', '#c8ffd8'], SPARK: ['#ffe14a', '#fffbe0'], SHADE: ['#d040ff', '#ff9af0'],
  STONE: ['#ffb040', '#ffe8b0'], FROST: ['#7ae8ff', '#ffffff'], ASTRAL: ['#ff6ad8', '#ffd0f4'], PSYCHIC: ['#e040ff', '#ffb0ff'], VENOM: ['#a040ff', '#d8ff60'],
  STEEL: ['#a8c8ff', '#ffffff'], GALE: ['#5affd0', '#e0fff6'], DRACO: ['#ff7a1a', '#ffe060'], ANCIENT: ['#ffc23a', '#fff2b0'], WATCHER: ['#7a8aff', '#e0e6ff'] };
const ACC = '#5ad8ff'; // the cool second light that runs through the rings
const colors = type => COL[type] || ['#b07aff', '#f0e0ff'];
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`; };
const rnd = s => { let x = Math.sin(s * 12.9898) * 43758.5453; return x - Math.floor(x); };

// four rings, each tilted on its own axis and turning at its own speed; each is broken into a few arcs
const RINGS = [{ R: 1.3, tx: 1.15, tz: 0.15, sp: 1.3, gaps: 2, acc: false }, { R: 1.62, tx: 0.45, tz: -0.5, sp: -0.9, gaps: 3, acc: true },
  { R: 1.9, tx: 0.95, tz: 1.0, sp: 0.6, gaps: 2, acc: false }, { R: 1.42, tx: 1.3, tz: -1.2, sp: -1.4, gaps: 3, acc: false }];

function ringPts(rg, r, t, seed) {
  const pts = [], a0 = t * rg.sp + seed, ct = Math.cos(rg.tx), st = Math.sin(rg.tx), cz = Math.cos(rg.tz + t * 0.15), sz = Math.sin(rg.tz + t * 0.15);
  for (let i = 0; i <= 72; i++) {
    const a = a0 + i / 72 * Math.PI * 2, wob = 1 + Math.sin(a * 7 + t * 5) * 0.015; // a little jitter, like crackling energy
    let x = Math.cos(a) * rg.R * r * wob, y = Math.sin(a) * rg.R * r * wob, z = 0;
    const y2 = y * ct - z * st, z2 = y * st + z * ct; y = y2; z = z2; // tilt about x
    const x3 = x * cz - y * sz, y3 = x * sz + y * cz; // then about the view axis
    pts.push({ x: x3, y: y3, z, on: Math.sin(i / 72 * Math.PI * 2 * rg.gaps + seed * 3) > -0.8 });
  }
  return pts;
}
function strokeRing(ctx, cx, cy, pts, front, c, k, lw) {
  for (const [w, a] of [[lw * 3.5, 0.16], [lw * 1.6, 0.6], [lw * 0.55, 0.55]]) { // glow, then a brighter core, then a white-hot centre line
    ctx.strokeStyle = w === lw * 0.7 ? rgba('#ffffff', a * k * (front ? 1 : 0.5)) : rgba(c, a * k * (front ? 1 : 0.45)); ctx.lineWidth = w; ctx.beginPath();
    let pen = false;
    for (const p of pts) { const draw = p.on && (p.z >= 0) === front; if (draw) { pen ? ctx.lineTo(cx + p.x, cy + p.y) : ctx.moveTo(cx + p.x, cy + p.y); pen = true; } else pen = false; }
    ctx.stroke();
  }
}
function bolt(ctx, cx, cy, r, seed, c, k) { // jagged lightning that crawls over the sphere
  const a = rnd(seed) * 6.283, a2 = a + 1.2 + rnd(seed + 1) * 2, n = 7;
  ctx.beginPath();
  for (let i = 0; i <= n; i++) { const u = i / n, an = a + (a2 - a) * u, rr = r * (0.55 + 0.4 * Math.sin(u * Math.PI)), j = (rnd(seed + i * 3.1) - 0.5) * r * 0.25;
    const x = cx + Math.cos(an) * rr + j, y = cy + Math.sin(an) * rr * 0.85 + j; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.strokeStyle = rgba(c, 0.45 * k); ctx.lineWidth = Math.max(1, r * 0.06); ctx.stroke();
  ctx.strokeStyle = rgba('#ffffff', 0.8 * k); ctx.lineWidth = Math.max(0.5, r * 0.022); ctx.stroke();
}

/** draw the orb at (x, y), sphere radius r. k: how charged it is (0..1); type: the Monstar's element. */
function draw(ctx, x, y, r, type, now = performance.now(), seed = 0, k = 1) {
  if (!(r > 0.5)) return;
  const [c1, c2] = colors(type), t = now / 1000, full = k >= 0.999, pulse = full ? 0.85 + Math.sin(t * 9) * 0.15 : 1, kk = (0.35 + 0.65 * k) * pulse;
  const rings = RINGS.map((rg, i) => ({ rg, pts: ringPts(rg, r, t * (0.6 + k * 0.8), seed + i * 1.7) }));
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // the halo
  const h = ctx.createRadialGradient(x, y, r * 0.3, x, y, r * 2.6); h.addColorStop(0, rgba(c1, 0.45 * kk)); h.addColorStop(0.45, rgba(c1, 0.14 * kk)); h.addColorStop(1, rgba(c1, 0));
  ctx.fillStyle = h; ctx.beginPath(); ctx.arc(x, y, r * 2.6, 0, 7); ctx.fill();
  for (const { rg, pts } of rings) strokeRing(ctx, x, y, pts, false, rg.acc ? ACC : c1, kk, Math.max(0.8, r * 0.045)); // the far side of the rings
  ctx.restore();
  // the glass sphere: dark heart, bright rim, swirling core
  ctx.save();
  const g = ctx.createRadialGradient(x - r * 0.25, y - r * 0.3, r * 0.1, x, y, r); g.addColorStop(0, rgba(c2, 0.5 * kk)); g.addColorStop(0.45, rgba(c1, 0.45 * kk)); g.addColorStop(0.8, rgba(c1, 0.75 * kk)); g.addColorStop(0.96, rgba(c2, 0.95 * kk)); g.addColorStop(1, rgba(c1, 0.6 * kk));
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.clip(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) { const a = t * (1.2 + i * 0.3) + i * 2.1 + seed; ctx.strokeStyle = rgba(i % 2 ? c2 : c1, 0.22 * kk); ctx.lineWidth = r * 0.16; // the swirl inside
    ctx.beginPath(); ctx.ellipse(x, y, r * (0.75 - i * 0.1), r * (0.22 + i * 0.05), a, 0, Math.PI * 1.2); ctx.stroke(); }
  const fl = Math.floor(now / 70); for (let i = 0; i < (full ? 2 : k > 0.5 ? 1 : 0); i++) bolt(ctx, x, y, r, fl * 7.3 + i * 13 + seed, c2, kk); // crackling charge
  ctx.restore();
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = rgba('#ffffff', 0.75 * kk); ctx.beginPath(); ctx.ellipse(x - r * 0.35, y - r * 0.42, r * 0.28, r * 0.13, -0.6, 0, 7); ctx.fill(); // the shine on the glass
  ctx.strokeStyle = rgba(c2, 0.9 * kk); ctx.lineWidth = Math.max(1, r * 0.05); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
  for (const { rg, pts } of rings) strokeRing(ctx, x, y, pts, true, rg.acc ? ACC : c1, kk, Math.max(0.8, r * 0.045)); // the near side of the rings
  for (let i = 0; i < 14; i++) { const a = t * 0.7 + i * 2.4 + seed, d = r * (1.3 + rnd(i + seed) * 1.2), tw = Math.max(0, Math.sin(t * (3 + i % 4) + i)); // sparkling dust
    ctx.fillStyle = rgba(i % 3 ? c2 : '#ffffff', tw * kk); ctx.beginPath(); ctx.arc(x + Math.cos(a) * d, y + Math.sin(a * 1.3) * d * 0.8, Math.max(0.6, r * 0.045), 0, 7); ctx.fill(); }
  ctx.restore();
}

window.PMOrb = { draw, colors };
