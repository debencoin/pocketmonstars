'use strict';
// Raise: look after any of your Monstars like a virtual pet (bought, gifted, bred or caught in the wild). Food, Joy, Energy and
// Hygiene drop in real time; feed it berries (it has a secret favourite), play catch-the-orbs, hit the training stone, pet it,
// bathe it and put it to bed. Every act of care gives it EXP (more when it is well cared for and trusts you), up to a daily cap,
// and a daily streak adds a bonus. It lives in its own little home in 3D, walking around on its own body.
(() => {
const S = window.PMStake, API = window.PMArenaApi, PA = window.PMArena; if (!S || !PA || !S.raiseList) return;
const { SPECIES } = S.Monstars;
const q = id => document.getElementById(id), esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nav = document.querySelector('header nav'), main = document.querySelector('main');
const btn = document.createElement('button'); btn.textContent = 'Raise'; btn.dataset.tab = 'raise'; btn.onclick = () => window.tab('raise');
const after = nav?.querySelector('[data-tab=collection]'); nav?.insertBefore(btn, after ? after.nextSibling : null);
const sec = document.createElement('section'); sec.id = 'raise'; sec.className = 'view hidden'; main.insertBefore(sec, main.querySelector('footer'));

const BERRIES = [['ember', 'Ember', '#ff5a1f'], ['tide', 'Tide', '#3a9aff'], ['grove', 'Grove', '#4caa3a'], ['spark', 'Spark', '#ffd23f'], ['frost', 'Frost', '#9ae8ff']];
const METERS = [['food', 'Food', '#ff9a3a'], ['joy', 'Joy', '#ff6ad0'], ['energy', 'Energy', '#ffd23f'], ['hygiene', 'Hygiene', '#5ad0ff'], ['bond', 'Bond', '#b07aff']];

const style = document.createElement('style');
style.textContent = `
#raise{padding-bottom:12px}
#raise .rs-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 6px}
#raise .rs-top h1{margin:0;font-size:20px}
#raise .rs-top .pill{padding:4px 10px;font-size:11px}
#raise .rs-pick{display:flex;gap:6px;overflow-x:auto;padding:2px 2px 6px;scrollbar-width:none}
#raise .rs-pick::-webkit-scrollbar{display:none}
#raise .rs-pick .gd-pick{flex:0 0 58px;padding:2px}#raise .rs-pick .gd-pick img{max-width:34px}#raise .rs-pick .gd-pick small{font-size:9px;line-height:1.1}
#raise .rs-stage{position:relative;border-radius:16px;overflow:hidden;border:1px solid var(--line);background:#0b1020;height:clamp(290px,calc(100svh - 450px),620px)}
#raise canvas{display:block;width:100%;height:100%;touch-action:manipulation;cursor:pointer}
#raise .rs-hud{position:absolute;left:10px;top:8px;right:10px;display:flex;justify-content:space-between;gap:8px;pointer-events:none;font-weight:800;font-size:15px;text-shadow:0 2px 4px #000}
#raise .rs-hud small{display:block;font-weight:600;font-size:12px;opacity:.9}
#raise .rs-low{position:absolute;left:8px;right:8px;bottom:8px;background:rgba(8,12,24,.72);border-radius:12px;padding:6px 8px;pointer-events:none}
#raise .rs-meters{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}
#raise .rs-m b{display:flex;justify-content:space-between;font-size:10px;font-weight:800}
#raise .rs-bar{height:6px;border-radius:6px;background:#1c2540;overflow:hidden;margin-top:3px}
#raise .rs-bar i{display:block;height:100%;border-radius:6px;transition:width .4s}
#raise .rs-m.low b{color:#ff6a6a}
#raise .rs-exp{height:5px;border-radius:5px;background:#1c2540;overflow:hidden;margin-top:6px}#raise .rs-exp i{display:block;height:100%;background:linear-gradient(90deg,#ffd23f,#ff9a3a)}
#raise .rs-toast{position:absolute;left:50%;top:52px;transform:translateX(-50%);max-width:92%;text-align:center;background:rgba(8,12,24,.88);border:1px solid var(--line);border-radius:14px;padding:8px 14px;font-weight:800;font-size:14px;pointer-events:none;transition:opacity .3s}
#raise .rs-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px}
#raise .rs-grid button{min-height:58px;border-radius:16px;border:1px solid var(--line);background:linear-gradient(180deg,#1a2444,#111830);color:inherit;font-weight:800;font-size:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:6px;-webkit-tap-highlight-color:transparent}
#raise .rs-grid button:active{transform:scale(.96)}
#raise .rs-grid button i{font-style:normal;font-size:20px;line-height:1}
#raise .rs-grid button small{font-size:10px;font-weight:600;color:var(--muted)}
#raise .rs-grid button:disabled{opacity:.4}
#raise .rs-grid .rs-back{grid-column:1/-1;min-height:44px;flex-direction:row}
#raise .rs-dot{width:22px;height:22px;border-radius:50%;box-shadow:inset -4px -4px 5px rgba(0,0,0,.35),0 0 10px currentColor}
#raise .rs-info{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;font-size:12px;font-weight:700;color:var(--muted);margin-top:8px}
#raise .gd-pick small.rs-mood{color:#ffd23f}
#raise .rs-cp i{background:linear-gradient(90deg,#b07aff,#5affd0)}
#raise .rs-info b{color:#fff}#raise .rs-info .rs-lock{color:#ffb04a}#raise .rs-val{color:#5affd0}
#raise details{margin-top:12px}#raise summary{cursor:pointer;font-weight:800}`;
document.head.appendChild(style);

sec.innerHTML = `<div class="rs-top"><h1>Raise</h1><span class="pill"><i class="dot"></i> <span id="rsStreak">0</span>-DAY STREAK</span></div>
  <div class="panel" id="rsSignin" hidden><p class="pv-note"><b>Sign in to raise your Monstars.</b> Their care and EXP are saved to your account.</p></div>
  <div id="rsMain" hidden>
    <div class="rs-pick" id="rsPick"></div>
    <div class="rs-stage" id="rsStage"><canvas id="rsCanvas" aria-label="Your Monstar's home"></canvas>
      <div class="rs-hud"><div id="rsName"></div><div id="rsMood" style="text-align:right"></div></div>
      <div class="rs-toast" id="rsToast" style="opacity:0"></div>
      <div class="rs-low"><div class="rs-meters" id="rsMeters"></div><div class="rs-exp"><i id="rsExp"></i></div><div class="rs-exp rs-cp"><i id="rsCp"></i></div></div></div>
    <div class="rs-grid" id="rsGrid"></div>
    <div class="rs-info"><span id="rsLv"></span><span id="rsUnlock"></span><span id="rsVal" class="rs-val"></span><span id="rsToday"></span><span id="rsTame"></span><span id="rsRanks"></span></div>
  </div>
  <details><summary>How raising works</summary><p class="muted">Raise any of your Monstars, even the ones you caught in the wild. Its Food, Joy, Energy and Hygiene drop in real time, even while the game is closed.
    <b>Every Monstar starts wild at heart:</b> until you tame it (its Bond reaches its own taming goal: easy wild Monstars need 20, the rarest special Monstars up to 60) it may back away from you, it won't train, and care gives less EXP. Feed it (each Monstar has a secret favourite berry), play with it and pet it to win its trust.
    Once tamed, train it in four drills: <b>Power</b> (strike the training stone), <b>Guard</b> (block the falling rocks), <b>Speed</b> (dash to the glowing marks) and <b>Energy</b> (practise its power moves on the sky runes). Each drill has its own rank.
    <b>Every level needs raising as well as EXP:</b> care earns raising points (the purple bar), and each level unlocks once there are enough. Battle EXP beyond that waits until you raise it. Hard-to-tame Monstars need more raising for every level. Care also gives EXP, up to a daily limit. <b>Raised value:</b> raising adds to what your Monstar is worth in SOL (its level, being tamed, its Bond, training ranks and daily streak, and how hard it is to tame); the value shows here, on the Market and on its NFT. A meter at 10 or below is a slip-up: slip-ups cut the EXP until they wear off. Come back every day for a streak bonus.</p></details>`;

let pets = new Map(), sel = null, timer = null, timer2 = null, raf = 0, busy = false;
const mine = () => (API?.mine?.() || []);
const monOf = sr => mine().find(m => m.serial === sr);
const DRILLS = [['power', 'Power', '✊', 'Strike the stone'], ['guard', 'Guard', '🛡', 'Block the rocks'], ['speed', 'Speed', '💨', 'Dash to the marks'], ['energy', 'Energy', '✴', 'Practise powers']];
let menu = 'main';
function grid() {
  const c = pets.get(sel), cd = k => { const t = (c?.cd?.[k] || 0) - Date.now(); return t > 0 ? Math.ceil(t / 1000) + 's' : ''; };
  const B = (a, icon, label, sub, extra = '') => `<button data-a="${a}" ${extra}><i>${icon}</i>${label}<small>${sub}</small></button>`;
  if (menu === 'feed') return BERRIES.map(([id, n, col]) => `<button data-a="feed" data-item="${id}"><span class="rs-dot" style="background:${col};color:${col}"></span>${n}<small>${c?.fav === id ? '♥ favourite' : cd('feed') || 'Berry'}</small></button>`).join('')
    + `<button data-a="feed" data-item="candy"><span class="rs-dot" style="background:#fff6c0;color:#ffd23f"></span>Candy<small>${cd('candy') || 'Joy +20'}</small></button><button class="rs-back" data-menu="main">← Back</button>`;
  if (menu === 'train') return DRILLS.map(([id, n, icon, sub]) => B('train', icon, n + (c?.train?.[id] ? ' · R' + c.train[id].rank : ''), cd('train') || sub, `data-drill="${id}"`)).join('') + `<button class="rs-back" data-menu="main">← Back</button>`;
  return [B('feed', '🍓', 'Feed', cd('feed') || 'Berries', 'data-menu="feed"'), B('play', '⚡', 'Play', cd('play') || 'Catch orbs'), B('train', '✊', 'Train', c && !c.tamed ? 'Tame it first' : cd('train') || '4 drills', 'data-menu="train"'),
    B('pet', '♥', c && !c.tamed ? 'Tame' : 'Pet', c && !c.tamed ? `Bond ${c.bond}/${c.tameAt}` : 'Bond +1'), B('bath', '🫧', 'Bath', cd('bath') || 'Clean up'), B('sleep', c?.asleep ? '☀' : '☾', c?.asleep ? 'Wake' : 'Sleep', 'Energy')].join('');
}

// ---------- the 3D body (the same rigs as the battles; the flat picture while a model loads or if it has none) ----------
const imgs = {};
function imgFor(m) { const k = m.speciesId + ':' + (m.stageId ?? 0); if (!imgs[k]) { imgs[k] = new Image(); imgs[k].src = PA.spriteSrc(m.speciesId, m.stageId); } return imgs[k]; }
function draw3D(ctx, n, x, y, h, f, col) {
  const o = { name: n, i: 9, now: performance.now() };
  const W = window;
  if (W.PMCreature?.has(n)) return W.PMCreature.ready(n) && W.PMCreature.draw(ctx, x, y, h, f, col, o);
  if (W.PMParticle?.has(n)) return W.PMParticle.ready(n) && W.PMParticle.draw(ctx, x, y, h, f, col, o);
  if (W.PMAngel?.has(n)) return W.PMAngel.ready(n) && W.PMAngel.draw(ctx, x, y, h, f, col, o);
  if (W.PMBoss?.has(n)) return W.PMBoss.ready(n) && W.PMBoss.draw(ctx, x, y, h, f, col, o);
  if (W.PMGirl?.has(n)) return W.PMGirl.ready(n) && W.PMGirl.draw(ctx, x, y, h, f, col, o);
  if (W.PMElemental?.has(n)) return W.PMElemental.draw(n, ctx, x, y, h, f);
  if (n === 'covo' && W.PMCovoRig) return W.PMCovoRig.draw(ctx, x, y, h * 1.05, f, col);
  if (W.PMChosen?.has?.(n)) return W.PMChosen.ready(n) && W.PMChosen.draw(ctx, x, y, h, f, col, o);
  return false;
}

// ---------- the home scene ----------
const cv = q('rsCanvas'), ctx = cv.getContext('2d');
let CW = 720, CH = 540, FLOOR = 440, MID = 360, NEST = 108, STONE = 626, SPOT = 540, HB = 230; // the scene fits the stage: tall on a phone, wide on a computer
function fit() { const st = q('rsStage'), w = st.clientWidth || 720, h = st.clientHeight || 405; CW = 720; CH = Math.round(720 * h / w);
  if (cv.width !== CW || cv.height !== CH) { cv.width = CW; cv.height = CH; }
  FLOOR = Math.round(CH * (CH > CW ? 0.76 : 0.8)); MID = CW / 2; NEST = CW * 0.15; STONE = CW * 0.86; SPOT = CW * 0.7; HB = Math.min(CW * 0.42, CH * 0.42); }
window.addEventListener('resize', () => { if (!sec.classList.contains('hidden')) fit(); });
const P = { booms: [], cg: 0, charge: null, lx: 0, ly: 1, aim: null, runes: [], shots: [], rocks: [], marks: [], shield: 0, x: 360, tx: 360, fx: 1, walk: 0, idleT: 2, ck: null, ct: 9, eatT: 0, hearts: [], parts: [], orbs: [], game: null, toastT: 0, berry: null };
const stars = Array.from({ length: 70 }, () => [Math.random(), Math.random() * 0.5, Math.random()]);
function scene(t) {
  const hr = new Date().getHours(), night = hr < 6 || hr >= 19, dusk = hr === 18 || hr === 6;
  const g = ctx.createLinearGradient(0, 0, 0, CH);
  if (night) { g.addColorStop(0, '#070a1e'); g.addColorStop(0.6, '#1a1440'); g.addColorStop(1, '#0c0a1a'); }
  else if (dusk) { g.addColorStop(0, '#2a2a6a'); g.addColorStop(0.55, '#ff8a5a'); g.addColorStop(1, '#2a1a20'); }
  else { g.addColorStop(0, '#3a8ae0'); g.addColorStop(0.6, '#9ad8ff'); g.addColorStop(1, '#2a4030'); }
  ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH);
  if (night) { for (const [x, y, k] of stars) { ctx.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(t * (0.5 + k) + x * 50)); ctx.fillStyle = '#fff'; ctx.fillRect(x * CW, y * CH, 2, 2); } ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff6d8'; ctx.beginPath(); ctx.arc(CW - 110, 80, 30, 0, 7); ctx.fill(); ctx.fillStyle = '#1a1440'; ctx.beginPath(); ctx.arc(CW - 122, 73, 26, 0, 7); ctx.fill(); }
  else { const sg = ctx.createRadialGradient(140, 90, 4, 140, 90, 120); sg.addColorStop(0, '#fffbe0'); sg.addColorStop(0.25, 'rgba(255,240,180,.7)'); sg.addColorStop(1, 'rgba(255,240,180,0)'); ctx.fillStyle = sg; ctx.fillRect(0, 0, 300, 240); }
  // distant hills
  ctx.fillStyle = night ? '#141a34' : '#3f7a52'; ctx.beginPath(); const hz = FLOOR - 70; ctx.moveTo(0, hz); for (let x = 0; x <= CW; x += 40) ctx.lineTo(x, hz - 30 + Math.sin(x / 120) * 26 + Math.sin(x / 47) * 8); ctx.lineTo(CW, CH); ctx.lineTo(0, CH); ctx.fill();
  // the ground
  const gg = ctx.createLinearGradient(0, FLOOR - 60, 0, CH); gg.addColorStop(0, night ? '#1c2a2a' : '#5aa860'); gg.addColorStop(1, night ? '#0c1414' : '#2e6a3a'); ctx.fillStyle = gg; ctx.fillRect(0, FLOOR - 50, CW, CH);
  // its home: a glowing rune circle, a nest of moss and the training stone
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = 'rgba(160,200,255,.35)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(MID, FLOOR + 8, CW * 0.38, 40, 0, 0, 7); ctx.stroke();
  ctx.setLineDash([6, 10]); ctx.lineDashOffset = -t * 20; ctx.beginPath(); ctx.ellipse(MID, FLOOR + 8, CW * 0.34, 33, 0, 0, 7); ctx.stroke(); ctx.restore();
  ctx.fillStyle = night ? '#2a2030' : '#6a4a2a'; ctx.beginPath(); ctx.ellipse(NEST, FLOOR + 14, 74, 20, 0, 0, 7); ctx.fill(); ctx.fillStyle = night ? '#2a4a3a' : '#7ac060'; ctx.beginPath(); ctx.ellipse(NEST, FLOOR + 8, 62, 13, 0, 0, 7); ctx.fill();
  const sx = STONE, sy = FLOOR + 10, hitK = P.stoneHit > 0 ? P.stoneHit : 0; // the training stone, with a rune that lights when struck
  ctx.save(); ctx.translate(sx + (Math.random() - 0.5) * 8 * hitK, sy); ctx.fillStyle = '#5a5a66'; ctx.beginPath(); ctx.moveTo(-40, 0); ctx.lineTo(-34, -96); ctx.lineTo(-4, -120); ctx.lineTo(30, -100); ctx.lineTo(40, 0); ctx.fill();
  ctx.fillStyle = '#3a3a44'; ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(30, -100); ctx.lineTo(40, 0); ctx.fill();
  ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = `rgba(120,220,255,${0.35 + hitK * 0.65})`; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(0, -60, 16, 0, 7); ctx.moveTo(0, -84); ctx.lineTo(0, -36); ctx.stroke(); ctx.restore();
}
function drawMess(t, care) {
  for (let i = 0; i < (care?.mess || 0); i++) { const x = CW * (0.3 + i * 0.18), y = FLOOR + 22; ctx.fillStyle = '#6a4a8a'; ctx.beginPath(); ctx.ellipse(x, y, 26, 9, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#9a6ac8'; ctx.beginPath(); ctx.arc(x - 6, y - 8, 9, 0, 7); ctx.arc(x + 6, y - 12, 7, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(160,255,120,.5)';
    for (let k = 0; k < 3; k++) { const yy = y - 20 - ((t * 20 + k * 13) % 40); ctx.fillRect(x - 10 + k * 9 + Math.sin(t * 3 + k) * 3, yy, 2, 6); } }
}
const part = (x, y, vx, vy, col, life = 0.8, sz = 4) => P.parts.push({ x, y, vx, vy, col, life, max: life, sz });
function heart(x, y) { P.hearts.push({ x, y, t: 0 }); }

let last = performance.now();
function frame(now) {
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000), t = now / 1000; last = now;
  const m = monOf(sel), care = pets.get(sel); if (!m) return;
  const sp = SPECIES[m.speciesId], n = sp.art, asleep = care?.asleep;
  scene(t); drawMess(t, care);
  // moving around: wanders on its own; heads for orbs in a game; walks to the stone to train; curls up in the nest to sleep
  const G = P.game;
  if (asleep) P.tx = NEST;
  else if (G?.kind === 'play') { const o = P.orbs.find(o => !o.got); if (o) P.tx = Math.max(60, Math.min(CW - 60, o.x)); }
  else if (G?.kind === 'power') P.tx = SPOT;
  else if (G?.kind === 'guard' || G?.kind === 'energy') P.tx = MID;
  else if (G?.kind === 'speed') { const mk = P.marks.find(k => k.tapped && !k.got); if (mk) P.tx = mk.x; }
  else { P.idleT -= dt; if (P.idleT <= 0 && Math.abs(P.tx - P.x) < 4) { P.tx = CW * (0.22 + Math.random() * 0.56); P.idleT = 2 + Math.random() * 4; } }
  const d = P.tx - P.x, spd = G ? 330 : 120, moving = Math.abs(d) > 4 && !(P.eatT > 0);
  if (moving) { P.x += Math.sign(d) * Math.min(Math.abs(d), spd * dt); P.fx = Math.sign(d); }
  else if (G?.kind === 'power') P.fx = 1;
  P.ct += dt; P.eatT -= dt; P.stoneHit = Math.max(0, (P.stoneHit || 0) - dt * 3);
  { const aim = P.aim; let wx, wy; // where it looks: straight at you when it stands; three-quarter toward where it walks; at the rune it aims at
    if (aim) { wx = Math.sign(aim.x - P.x) * 0.6; wy = 0.75; } else if (moving && !asleep) { wx = P.fx * 0.75; wy = 0.6; } else if (G?.kind === 'power') { wx = 0.9; wy = 0.4; } else { wx = 0; wy = 1; }
    P.lx += (wx - P.lx) * Math.min(1, dt * 6); P.ly += (wy - P.ly) * Math.min(1, dt * 6); }
  const f = { fx: P.lx, fy: P.ly, mv: moving && !asleep ? 1 : 0, ds: moving && (G?.kind === 'play' || G?.kind === 'speed') ? 1 : 0, ck: P.ct < 0.7 ? P.ck : null, ct: P.ct, hp: 1, hu: 0, sg: m.stageId ?? 0, cg: P.cg || 0, st: null };
  const col = sp.color || '#9fe8ff', H2 = HB, Y = FLOOR + 6;
  // a soft shadow, then the body
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(P.x, Y + 2, HB * 0.3, 13, 0, 0, 7); ctx.fill();
  if (asleep) ctx.globalAlpha = 0.85;
  if (!draw3D(ctx, n, P.x, Y, H2, f, col)) { const im = imgFor(m); if (im.complete && im.naturalWidth) { const h = H2 * 1.1, w = h * im.naturalWidth / im.naturalHeight, bob = moving ? Math.abs(Math.sin(t * 10)) * 8 : Math.sin(t * 2) * 3;
      ctx.save(); ctx.translate(P.x, Y - bob); if (P.fx < 0) ctx.scale(-1, 1); ctx.imageSmoothingEnabled = true; ctx.drawImage(im, -w / 2, -h, w, h); ctx.restore(); } }
  ctx.globalAlpha = 1;
  if (window.PMOrb) { // its Spirit Orb floats by its shoulder, drifting gently (dims while it sleeps)
    window.PMOrb.draw(ctx, P.x + HB * 0.56 + Math.sin(t * 0.7) * HB * 0.06, Y - HB * 0.82 + Math.sin(t * 1.9) * 9, HB * 0.12, sp.type, now, 5, asleep ? 0.3 : 1); }
  if (asleep) { ctx.font = '900 26px Inter, sans-serif'; ctx.fillStyle = '#cfe0ff'; for (let k = 0; k < 3; k++) { const u = (t * 0.5 + k / 3) % 1; ctx.globalAlpha = 1 - u; ctx.fillText('z', P.x + 40 + u * 40, Y - HB * 0.85 - u * 70 - k * 4); } ctx.globalAlpha = 1; }
  // eating: the berry flies to it and bursts into sparkles
  if (P.berry) { const b = P.berry; b.t += dt; const u = Math.min(1, b.t / 0.5), bx = b.x0 + (P.x - b.x0) * u, by = 120 + (Y - HB * 0.65 - 120) * u - Math.sin(u * Math.PI) * 60;
    ctx.fillStyle = b.col; ctx.beginPath(); ctx.arc(bx, by, 12, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.beginPath(); ctx.arc(bx - 4, by - 4, 4, 0, 7); ctx.fill();
    if (u >= 1) { for (let k = 0; k < 14; k++) part(P.x, Y - HB * 0.65, (Math.random() - 0.5) * 220, -Math.random() * 200, b.col, 0.7, 4); if (b.fav) for (let k = 0; k < 4; k++) heart(P.x + (k - 1.5) * 26, Y - HB * 0.9); P.berry = null; } }
  // minigames
  if (G) { G.t -= dt;
    if (G.kind === 'play') { G.spawn -= dt; if (G.spawn <= 0 && G.made < 24) { G.made++; G.spawn = 0.55 + Math.random() * 0.25; P.orbs.push({ x: CW * (0.1 + Math.random() * 0.8), y: FLOOR - HB * 1.1 - Math.random() * Math.min(260, FLOOR * 0.45), life: 1.3, got: false }); }
      for (const o of P.orbs) { o.life -= dt; if (!o.got && Math.abs(o.x - P.x) < 40 && o.y > FLOOR - HB) { o.got = true; G.score++; burstAt(o.x, o.y, '#ffd23f'); } }
      P.orbs = P.orbs.filter(o => o.life > 0 && !o.got);
      for (const o of P.orbs) { const r = 22 + Math.sin(t * 9 + o.x) * 3, gr = ctx.createRadialGradient(o.x, o.y, 2, o.x, o.y, r * 1.8); gr.addColorStop(0, '#fff'); gr.addColorStop(0.35, '#ffd23f'); gr.addColorStop(1, 'rgba(255,210,63,0)');
        ctx.globalAlpha = Math.min(1, o.life * 3); ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(o.x, o.y, r * 1.8, 0, 7); ctx.fill(); ctx.globalAlpha = 1; } }
    if (G.kind === 'guard') { G.spawn -= dt; if (G.spawn <= 0) { G.spawn = 0.7 + Math.random() * 0.35; P.rocks.push({ x: P.x + (Math.random() - 0.5) * HB * 0.9, y: -30, vy: 160 + Math.random() * 90, r: 20 + Math.random() * 10, rot: 0 }); }
      for (const k of P.rocks) { k.y += k.vy * dt; k.rot += dt * 4; if (!k.out && k.y > Y - HB * 0.55) { k.out = true; P.ck = 'special'; P.ct = 0.5; burstAt(k.x, k.y, '#9a8458'); toast('Ouch! Tap the rocks before they land.'); } }
      P.rocks = P.rocks.filter(k => !k.out && !k.got);
      for (const k of P.rocks) { ctx.save(); ctx.translate(k.x, k.y); ctx.rotate(k.rot); ctx.fillStyle = '#7a6a54'; ctx.beginPath(); for (let a = 0; a < 7; a++) { const rr = k.r * (0.75 + ((a * 37) % 10) / 30); ctx.lineTo(Math.cos(a / 7 * 6.283) * rr, Math.sin(a / 7 * 6.283) * rr); } ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(-k.r * 0.4, -k.r * 0.5, k.r * 0.5, k.r * 0.3); ctx.restore(); }
      if (P.shield > 0) { P.shield -= dt; ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = `rgba(120,220,255,${P.shield * 2})`; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(P.x, Y - HB * 0.5, HB * 0.62, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke(); ctx.restore(); } }
    if (G.kind === 'energy') { G.spawn -= dt; if (G.spawn <= 0 && P.runes.filter(r => !r.hit).length < 3) { G.spawn = 0.6 + Math.random() * 0.4; P.runes.push({ x: CW * (0.12 + Math.random() * 0.76), y: FLOOR - HB * 1.25 - Math.random() * Math.max(60, FLOOR - HB * 1.25 - 150), life: 3.2, r: 30, ph: Math.random() * 6 }); }
      if (P.charge) { P.charge.t += dt; P.cg = Math.min(1, P.charge.t / 0.35); if (P.charge.t >= 0.35) { const tg = P.charge.rune, sx = P.x, sy = Y - HB * 0.6; P.shots.push({ x: sx, y: sy, x0: sx, y0: sy, tg, t: 0 }); P.ck = 'special'; P.ct = 0; P.cg = 0; P.charge = null; } }
      for (const sh of P.shots) { sh.t += dt; const u = Math.min(1, sh.t / 0.35); sh.x = sh.x0 + (sh.tg.x - sh.x0) * u; sh.y = sh.y0 + (sh.tg.y - sh.y0) * u - Math.sin(u * Math.PI) * 30;
        const a = Math.atan2(sh.tg.y - sh.y0, sh.tg.x - sh.x0); if (window.PMEnergy) window.PMEnergy.orb(ctx, sh.x, sh.y, a, HB * 0.28, col, '#ffffff', 'orb', now, 3); else { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(sh.x, sh.y, 14, 0, 7); ctx.fill(); }
        if (u >= 1 && !sh.done) { sh.done = true; sh.tg.hit = true; sh.tg.life = 0.4; G.score += 2; burstAt(sh.tg.x, sh.tg.y, col); if (window.PMEnergy) P.booms.push({ x: sh.tg.x, y: sh.tg.y, t: 0 }); } }
      P.shots = P.shots.filter(sh => !sh.done);
      for (const b of P.booms) { b.t += dt; window.PMEnergy?.burst(ctx, b.x, b.y, HB * 0.8, col, '#ffffff', Math.min(1, b.t / 0.45), now); } P.booms = P.booms.filter(b => b.t < 0.45);
      for (const r of P.runes) { r.life -= dt; const a = Math.min(1, r.life * 2) * (r.hit ? 0.5 : 1), rr = r.r + Math.sin(t * 4 + r.ph) * 3; ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = a;
        ctx.strokeStyle = r.hit ? '#ffffff' : '#c8a0ff'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(r.x, r.y, rr, 0, 7); ctx.stroke(); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(r.x, r.y, rr * 0.6, t * 2 + r.ph, t * 2 + r.ph + 4.4); ctx.stroke();
        ctx.beginPath(); for (let k = 0; k < 3; k++) { const an = t * -1.5 + k * 2.09 + r.ph; ctx.moveTo(r.x, r.y); ctx.lineTo(r.x + Math.cos(an) * rr * 0.9, r.y + Math.sin(an) * rr * 0.9); } ctx.stroke(); ctx.restore(); }
      P.runes = P.runes.filter(r => r.life > 0); P.aim = P.charge?.rune || P.shots[0]?.tg || null; }
    if (G.kind === 'speed') { G.spawn -= dt; if (G.spawn <= 0 && !P.marks.some(k => !k.got && !k.gone)) { G.spawn = 0.25; P.marks.push({ x: CW * (0.1 + Math.random() * 0.8), life: 2.2 }); }
      for (const k of P.marks) { k.life -= dt; if (k.life <= 0 && !k.got) k.gone = true; if (k.tapped && !k.got && !k.gone && Math.abs(P.x - k.x) < 18) { k.got = true; G.score += 2; burstAt(k.x, FLOOR, '#5affd0'); } }
      P.marks = P.marks.filter(k => !k.got && !k.gone);
      for (const k of P.marks) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; const a = Math.min(1, k.life); ctx.strokeStyle = `rgba(90,255,208,${a})`; ctx.fillStyle = `rgba(90,255,208,${a * 0.25})`; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(k.x, FLOOR + 10, 44, 13, 0, 0, 7); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(k.x, FLOOR - 70 - Math.sin(t * 8) * 8); ctx.lineTo(k.x, FLOOR); ctx.stroke(); ctx.restore(); } }
    const lbl = { energy: 'Tap the runes to blast them!', play: 'Tap the orbs!', power: 'Tap fast: strike the stone!', guard: 'Tap the rocks to block!', speed: 'Tap the glowing marks!' }[G.kind];
    ctx.fillStyle = 'rgba(8,12,24,.75)'; ctx.fillRect(CW / 2 - 200, 60, 400, 50); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '900 24px Inter, sans-serif';
    ctx.fillText(`${lbl}  ${G.score}  ·  ${Math.max(0, Math.ceil(G.t))}s`, CW / 2, 94); ctx.textAlign = 'start';
    if (G.t <= 0) endGame(); }
  // hearts and sparkles
  for (const h of P.hearts) { h.t += dt; const a = 1 - h.t / 1.4; if (a <= 0) continue; ctx.globalAlpha = a; ctx.fillStyle = '#ff5a9a'; const x = h.x + Math.sin(h.t * 5) * 6, y = h.y - h.t * 60, s = 10;
    ctx.beginPath(); ctx.moveTo(x, y + s); ctx.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.6, y - s * 1.4, x, y - s * 0.4); ctx.bezierCurveTo(x + s * 0.6, y - s * 1.4, x + s * 1.6, y - s * 0.2, x, y + s); ctx.fill(); ctx.globalAlpha = 1; }
  P.hearts = P.hearts.filter(h => h.t < 1.4);
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (const p of P.parts) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 300 * dt; ctx.globalAlpha = Math.max(0, p.life / p.max); ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(p.x, p.y, p.sz, 0, 7); ctx.fill(); }
  ctx.restore(); ctx.globalAlpha = 1; P.parts = P.parts.filter(p => p.life > 0);
  // a happy Monstar gives off a shimmer now and then
  if (!asleep && care && care.quality > 1 && Math.random() < 0.08) part(P.x + (Math.random() - 0.5) * 90, Y - Math.random() * 200, 0, -30, '#fff6c0', 1, 2.5);
  P.toastT -= dt; if (P.toastT <= 0) q('rsToast').style.opacity = 0;
}
function burstAt(x, y, col) { for (let k = 0; k < 12; k++) part(x, y, (Math.random() - 0.5) * 260, -Math.random() * 220, col, 0.6, 4); }
function toast(msg) { const el = q('rsToast'); el.textContent = msg; el.style.opacity = 1; P.toastT = 2.6; }

// tapping: pet it, catch orbs, or strike the stone
cv.addEventListener('pointerdown', e => {
  const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) * CW / r.width, y = (e.clientY - r.top) * CH / r.height, G = P.game;
  if (G?.kind === 'play') { const o = P.orbs.find(o => !o.got && Math.hypot(o.x - x, o.y - y) < 50); if (o) { o.got = true; G.score++; burstAt(o.x, o.y, '#ffd23f'); P.tx = o.x; } return; }
  if (G?.kind === 'power') { const now = performance.now(); if (now - (G.lastTap || 0) < 140) return; G.lastTap = now; if (Math.abs(P.x - SPOT) < 30) { G.score++; P.ck = 'basic'; P.ct = 0; P.stoneHit = 1; burstAt(STONE - 30, FLOOR - 50, '#7ad8ff'); } return; }
  if (G?.kind === 'guard') { const k = P.rocks.find(k => !k.got && Math.hypot(k.x - x, k.y - y) < k.r + 34); if (k) { k.got = true; G.score += 2; P.ck = 'basic'; P.ct = 0; P.shield = 0.5; burstAt(k.x, k.y, '#bfefff'); } return; }
  if (G?.kind === 'energy') { const r = P.runes.find(r => !r.hit && !r.aimed && Math.hypot(r.x - x, r.y - y) < r.r + 36); if (r && !P.charge) { r.aimed = true; P.charge = { rune: r, t: 0 }; } return; }
  if (G?.kind === 'speed') { const k = P.marks.find(k => !k.tapped && Math.abs(k.x - x) < 70 && y > FLOOR - 140); if (k) k.tapped = true; return; }
  if (Math.abs(x - P.x) < HB * 0.4 && y > FLOOR - HB * 1.1 && y < FLOOR + 30) doAct('pet');
});

// ---------- care actions ----------
function startGame(kind) {
  const a = kind === 'play' ? 'play' : 'train'; if (P.game || !canDo(a)) return;
  P.game = { kind, t: kind === 'play' ? 15 : 10, score: 0, spawn: 0.4, made: 0 }; P.orbs = []; P.rocks = []; P.marks = []; P.runes = []; P.shots = []; P.booms = []; P.charge = null; P.cg = 0;
  toast({ play: 'Catch the orbs: tap them!', power: 'Power drill: tap fast to strike the training stone!', guard: 'Guard drill: tap the falling rocks to block them!', speed: 'Speed drill: tap a glowing mark and it dashes there!', energy: 'Energy drill: tap a sky rune and it blasts it with its power!' }[kind]);
}
function endGame() { const G = P.game; P.game = null; P.orbs = []; P.rocks = []; P.marks = []; P.runes = []; P.shots = []; P.charge = null; P.cg = 0; P.aim = null; G.kind === 'play' ? doAct('play', { score: G.score }) : doAct('train', { score: G.score, drill: G.kind }); }
function canDo(a, item) { const c = pets.get(sel); if (!c) return false; const k = a === 'feed' && item === 'candy' ? 'candy' : a; return !((c.cd?.[k] || 0) > Date.now()); }
async function doAct(a, extra = {}) {
  if (busy || sel == null) return; busy = true;
  try {
    const r = await S.raiseAct(sel, a, extra);
    pets.set(sel, r.care); const arr = mine(), i = arr.findIndex(m => m.serial === sel); if (i >= 0) Object.assign(arr[i], r.monstar);
    if (a === 'feed') { const b = BERRIES.find(x => x[0] === extra.item); P.berry = { x0: MID, t: 0, col: b ? b[2] : '#fff6c0', fav: /LOVES/.test(r.msg) }; P.eatT = 0.6; }
    if (a === 'pet' && r.exp + 1 && !/backs away/.test(r.msg)) for (let k = 0; k < 3; k++) heart(P.x + (k - 1) * 30, FLOOR - HB * 1.0);
    if (/TAMED/.test(r.msg)) for (let k = 0; k < 8; k++) heart(P.x + (k - 3.5) * 22, FLOOR - HB * 1.1 - (k % 2) * 20);
    if (a === 'bath') for (let k = 0; k < 40; k++) part(P.x + (Math.random() - 0.5) * 120, FLOOR - Math.random() * HB, (Math.random() - 0.5) * 60, -60 - Math.random() * 80, Math.random() < 0.5 ? '#bfefff' : '#ffffff', 1.2, 5);
    if (a === 'train' || a === 'play') { P.tx = MID; menu = 'main'; } if (a === 'feed') menu = 'main';
    toast(r.msg + (r.exp ? `  +${r.exp} EXP` : '') + (r.levelUp ? '  LEVEL UP!' : ''));
    if (r.levelUp) for (let k = 0; k < 40; k++) part(P.x, FLOOR - HB * 0.5, (Math.random() - 0.5) * 400, -Math.random() * 400, k % 2 ? '#ffd23f' : '#ffffff', 1.2, 4);
    render();
  } catch (e) { toast(e.message); } finally { busy = false; }
}
sec.addEventListener('click', e => { const b = e.target.closest('[data-a],[data-menu]'); if (!b || !sec.contains(b) || b.disabled) return;
  if (b.dataset.menu && !(b.dataset.a === 'train' && b.dataset.drill)) { menu = b.dataset.menu; const gh = grid(); q('rsGrid').innerHTML = gh; q('rsGrid').dataset.h = gh; paintButtons(); return; }
  const a = b.dataset.a; if (a === 'play') return startGame('play'); if (a === 'train') return startGame(b.dataset.drill || 'power');
  doAct(a, b.dataset.item ? { item: b.dataset.item } : {}); });

// ---------- the panels ----------
function paintButtons() { const c = pets.get(sel); if (!c) return;
  q('rsGrid').querySelectorAll('[data-a]').forEach(b => { const a = b.dataset.a, menuBtn = b.dataset.menu && !b.dataset.drill;
    b.disabled = !!P.game || (c.asleep && !['sleep', 'pet'].includes(a)) || (a === 'train' && !c.tamed) || (!menuBtn && !canDo(a, b.dataset.item)); }); }
function render() {
  const signed = !!S.session(), list = mine();
  q('rsSignin').hidden = signed && list.length; q('rsMain').hidden = !signed || !list.length;
  if (signed && !list.length) q('rsSignin').innerHTML = '<p class="pv-note">You have no Monstars to raise yet. Catch one in the Wild Expedition or get one in the Market.</p>';
  if (!signed || !list.length) return;
  if (sel == null || !monOf(sel)) sel = list[0].serial;
  const pick = list.map(m => { const c = pets.get(m.serial); return `<button class="gd-pick" data-sr="${m.serial}" aria-pressed="${m.serial === sel}"><img src="${PA.spriteSrc(m.speciesId, m.stageId)}" alt="${esc(m.form || m.name)}"><small>Lv${m.level}</small>${c ? `<small class="rs-mood">${c.locked ? 'Raise me!' : esc(c.mood)}</small>` : ''}</button>`; }).join('');
  if (q('rsPick').dataset.h !== pick) { q('rsPick').innerHTML = pick; q('rsPick').dataset.h = pick;
    q('rsPick').querySelectorAll('[data-sr]').forEach(x => x.onclick = () => { sel = Number(x.dataset.sr); P.x = P.tx = MID; P.game = null; P.orbs = []; menu = 'main'; render(); }); }
  const m = monOf(sel), c = pets.get(sel); if (!m) return;
  q('rsName').innerHTML = `${esc((m.form || m.name || '').replace(/ #\d+$/, ''))}<small>Lv${m.level} · ${esc(m.type || '')}</small>`;
  q('rsLv').textContent = `Lv${m.level} · ${m.expInto ?? 0}/${m.expNeed ?? 1} EXP`; q('rsExp').style.width = Math.min(100, 100 * (m.expInto || 0) / (m.expNeed || 1)) + '%';
  if (!c) return;
  q('rsMood').innerHTML = `${esc(c.mood)}<small>Care ×${c.quality}${c.slips ? ` · ${c.slips} slip-up${c.slips > 1 ? 's' : ''}` : ''}</small>`;
  q('rsToday').textContent = `Care EXP today ${c.today}/${c.cap}`;
  q('rsCp').style.width = Math.min(100, 100 * c.cp / (c.cpNeed || 1)) + '%';
  q('rsUnlock').innerHTML = c.careLv > m.level ? `Lv${c.careLv} unlocked by raising: earn the EXP to reach it`
    : c.locked ? `<b class="rs-lock">EXP is ready: raise it to unlock Lv${m.level + 1} (${c.cp}/${c.cpNeed})</b>` : `Raise to unlock Lv${m.level + 1}: ${c.cp}/${c.cpNeed}`;
  q('rsVal').textContent = c.value ? `Raised value ≈ ${c.value.sol} SOL` : ''; q('rsStreak').textContent = c.streak;
  q('rsTame').textContent = (c.tamed ? '✓ Tamed' + (c.fav ? ` · loves ${BERRIES.find(b => b[0] === c.fav)?.[1]} Berries` : '') : `Wild: Bond ${c.bond}/${c.tameAt} to tame`) + ` · ${c.diffLabel} to tame`;
  q('rsRanks').textContent = c.tamed ? DRILLS.map(([id, n]) => `${n} R${c.train?.[id]?.rank || 0}`).join(' · ') : '';
  q('rsMeters').innerHTML = METERS.map(([k, n, col]) => `<div class="rs-m${k !== 'bond' && c[k] <= 20 ? ' low' : ''}"><b><span>${n}</span><span>${c[k]}</span></b><div class="rs-bar"><i style="width:${c[k]}%;background:${col}"></i></div></div>`).join('');
  const gh = grid(); if (q('rsGrid').dataset.h !== gh) { q('rsGrid').innerHTML = gh; q('rsGrid').dataset.h = gh; } paintButtons(); fit();
}
async function refresh() {
  if (!S.session()) { render(); return; }
  try { if (!mine().length) await API?.refreshMine?.(); } catch {}
  try { pets = new Map(((await S.raiseList()).pets || []).map(p => [p.serial, p.care])); } catch (e) { toast(e.message); }
  render();
}
window.PMRaise = { refresh };
const baseTab = window.tab;
window.tab = function (id) { baseTab(id); btn.classList.toggle('active', id === 'raise'); clearInterval(timer); clearInterval(timer2); cancelAnimationFrame(raf);
  if (id === 'raise') { fit(); refresh(); timer = setInterval(() => { refresh(); }, 60_000); timer2 = setInterval(() => sel != null && !busy && render(), 1000); last = performance.now(); raf = requestAnimationFrame(frame); } };
})();
