// Authoritative 1v1 arena simulation. The server runs it (and the browser runs it for guest practice);
// clients only send inputs and draw snapshots.
//
// Monstars move on their own in their species' style (pounce, dart, glide, stomp, blink, skate, prance,
// charge, hover). The player taps A / B to attack and can drag to take over movement at any time.
//
// Every species has two powers with their own shape, timing and hit area:
//   projectile  thrown attack that travels           bolt    instant line strike
//   whip        short-range lash                     cone    sustained spray, hits several times
//   beam        charge, then a long wide ray          strike  marks the rival's spot, erupts after a delay
//   levitate    lifts debris with psychic force, hurls it, then finishes with chained lightning
//
// Landing hits earns EXP. Monstars level up and evolve mid-match (Infant 1, Rookie 3, Champion 10,
// Ultimate 25, Mega 50, Ascended 80) and their stats grow immediately.
import { STAGE_PERKS, Monstar, effectiveness, statsAt, stageFor, expForLevel, expToNext, MAX_LEVEL, SPECIES, kitAt } from './monstars.mjs';

export const ARENA = Object.freeze({ w: 960, h: 540, radius: 30, roundSeconds: 90,
  rocks: [{ x: 300, y: 170, r: 24 }, { x: 660, y: 380, r: 24 }] });
export const TICK = 1 / 30;
// ---------- arena hazards and barriers (a new random layout every fight) ----------
// water: slows and hurts (water and ice Monstars are fine); lava: burns hard (fire and dragon Monstars are fine);
// crack (opened by earthquakes): you fall in, take a hit and get stuck a moment (earth and steel Monstars are fine).
// Benders who command that element (and COVO / COVA / Kena, who command all five) are never harmed. Flying or lifted Monstars float over them.
export const HAZARDS = Object.freeze({
  water: { dps: 0.022, slow: 0.6, immune: ['TIDE', 'FROST'], el: 'water', label: 'SPLASH!' },
  lava: { dps: 0.05, slow: 0.85, immune: ['EMBER', 'DRACO'], el: 'fire', label: 'LAVA!' },
  crack: { fall: 0.07, immune: ['STONE', 'STEEL'], el: 'earth', label: 'FELL IN!' },
  spikes: { dps: 0.03, slow: 0.75, immune: ['FROST', 'STEEL'], el: 'water', label: 'ICE SPIKES!' }, // Frozen Abyss
  bolt: { hit: 0.1, immune: ['SPARK'], el: 'lightning', label: 'THUNDERSTRIKE!' }, // Thunderstorm Citadel: a warning ring, then a bolt
  twister: { hit: 0.035, immune: ['GALE'], el: 'air', label: 'TORNADO!' }, // Tempest Coast: a tornado drifts across the coast
});
// Barriers block shots (and bodies): stone pillars, wooden fences and ice crystals.
export const WALLS = Object.freeze({ pillar: { r: 26 }, crystal: { r: 20 }, fence: { w: 104, h: 18 } });
const SPAWNS = [{ x: 170, y: 290 }, { x: 790, y: 290 }];
export function makeLayout(rand = Math.random, arena = 0) {
  const hz = [], wl = [], clear = (x, y, pad) => SPAWNS.every(s => Math.hypot(s.x - x, s.y - y) > 130 + pad) && [...hz, ...wl].every(o => Math.hypot(o.x - x, o.y - y) > (o.rx || o.r || 60) + pad + 40);
  const place = (pad, make) => { for (let i = 0; i < 40; i++) { const x = 130 + rand() * 700, y = 110 + rand() * 360; if (clear(x, y, pad)) return make(x, y); } return null; };
  const kinds = arena === 1 ? ['lava', 'lava'] : arena === 3 ? ['spikes', 'spikes'] : []; // the Inferno Rift has lava, the Frozen Abyss ice spikes; the other arenas bring their weather (bolts, quakes, a tornado)
  for (const k of kinds.slice(0, 1 + (rand() < 0.35 ? 1 : 0))) { const o = place(70, (x, y) => ({ k, x: Math.round(x), y: Math.round(y), rx: Math.round(60 + rand() * 30), ry: Math.round(32 + rand() * 16) })); if (o) hz.push(o); }
  const wk = (arena === 3 ? ['crystal', 'crystal', 'pillar'] : arena === 4 ? ['fence', 'pillar', 'fence'] : ['pillar', 'fence', 'pillar']).sort(() => rand() - 0.5); // just 1 or 2 barriers
  for (const k of wk.slice(0, 1 + (rand() < 0.5 ? 1 : 0))) { const o = place(40, (x, y) => k === 'fence' ? { k, x: Math.round(x), y: Math.round(y), w: rand() < 0.5 ? WALLS.fence.w : WALLS.fence.h, h: 0 } : { k, x: Math.round(x), y: Math.round(y), r: WALLS[k].r });
    if (o) { if (k === 'fence') { o.h = o.w === WALLS.fence.w ? WALLS.fence.h : WALLS.fence.w; } wl.push(o); } }
  return { hz, wl };
}
const inPatch = (o, x, y) => ((x - o.x) / o.rx) ** 2 + ((y - o.y) / o.ry) ** 2 < 1;
/** Is (x, y) inside a barrier? `pad` widens it (bodies are bigger than shots). */
export function wallAt(wl, x, y, pad = 0) { return (wl || []).find(w => w.r ? Math.hypot(x - w.x, y - w.y) < w.r + pad : Math.abs(x - w.x) < w.w / 2 + pad && Math.abs(y - w.y) < w.h / 2 + pad) || null; }
function hazardImmune(f, k) {
  const H = HAZARDS[k], el2 = SPECIES[f.speciesId]?.el2;
  return H.immune.includes(f.type) || el2 === 'all' || el2 === H.el || (k === 'water' && el2 === 'water');
}
/** Water, lava and cracks hurt the Monstars standing in them (no attacker: no SOL moves, only HP). */
function hazards(m, dt, events) {
  if (!m.layout) return;
  m.quakeT -= dt;
  if (m.quakeT <= 0) { // the ground shakes and opens a crack near someone
    m.quakeT = 9 + Math.random() * 6; const f = onField(m)[Math.floor(Math.random() * onField(m).length)], a = Math.random() * 6.283;
    const c = { k: 'crack', x: clamp(f.x + Math.cos(a) * 50, 120, ARENA.w - 120), y: clamp(f.y + Math.sin(a) * 30, 110, ARENA.h - 60), rx: 64, ry: 22, life: 9, id: m.nextId++ };
    m.cracks.push(c); events.push({ type: 'earthquake', x: Math.round(c.x), y: Math.round(c.y) });
  }
  // Thunderstorm Citadel: a red ring shows where lightning will land (1.2 s later). Tempest Coast: a tornado drifts across the floor.
  m.strikeT -= dt; m.twisterT -= dt;
  const fl = onField(m);
  if (m.strikeT <= 0 && fl.length) { m.strikeT = 3.2 + Math.random() * 1.6; const f = fl[Math.floor(Math.random() * fl.length)], a = Math.random() * 6.283, near = Math.random() < 0.6;
    m.cracks.push({ k: 'bolt', x: near ? clamp(f.x + Math.cos(a) * 60, 110, ARENA.w - 110) : 130 + Math.random() * 700, y: near ? clamp(f.y + Math.sin(a) * 40, 110, ARENA.h - 70) : 120 + Math.random() * 340, rx: 48, ry: 32, life: 1.9, id: m.nextId++ }); }
  if (m.twisterT <= 0 && fl.length) { m.twisterT = 11 + Math.random() * 4; const left = Math.random() < 0.5, y = 150 + Math.random() * 240;
    m.cracks.push({ k: 'twister', x: left ? 90 : ARENA.w - 90, y, rx: 44, ry: 30, life: 7, vx: (left ? 1 : -1) * 105, vy: (Math.random() - 0.5) * 50, id: m.nextId++ }); }
  for (const c of m.cracks) {
    c.life -= dt;
    if (c.k === 'twister') { c.x += c.vx * dt; c.y = clamp(c.y + c.vy * dt, 100, ARENA.h - 60); if (c.y <= 100 || c.y >= ARENA.h - 60) c.vy = -c.vy; }
    if (c.k !== 'bolt' && c.k !== 'twister') continue;
    const H = HAZARDS[c.k];
    if (c.k === 'bolt' && (c.done || c.life > 0.7)) continue;
    if (c.k === 'bolt') { c.done = true; events.push({ type: 'bolt', x: Math.round(c.x), y: Math.round(c.y) }); }
    for (const f of fl) {
      if (f.hp <= 0 || !inPatch(c, f.x, f.y) || hazardImmune(f, c.k)) continue;
      f.hzCd = f.hzCd || {}; if ((f.hzCd[c.id] || 0) > m.t) continue; f.hzCd[c.id] = m.t + (c.k === 'bolt' ? 99 : 0.7);
      const dmg = Math.max(1, Math.round(f.maxHp * H.hit)); f.hp = Math.max(0, f.hp - dmg); f.hurtT = 0.3;
      if (c.k === 'bolt') f.recT = Math.max(f.recT, 0.6); else { const [nx, ny] = norm(f.x - c.x, f.y - c.y || 1); f.vx += nx * 260 + c.vx * 1.5; f.vy += ny * 260; }
      events.push({ type: 'hazard', side: f.side, k: c.k, damage: dmg, x: Math.round(f.x), y: Math.round(f.y), label: H.label });
    }
  }
  m.cracks = m.cracks.filter(c => c.life > 0 && (c.k !== 'twister' || (c.x > 20 && c.x < ARENA.w - 20)));
  for (const f of onField(m)) {
    if (f.hp <= 0) continue;
    const air = MOTION[f.motion]?.float || f.levT > 0 || (f.status && STATUS[f.status.k].lift) || f.dashT > 0;
    f.hzSlow = 1;
    if (air) continue;
    for (const o of [...m.layout.hz, ...m.cracks]) {
      if (o.k === 'bolt' || o.k === 'twister' || !inPatch(o, f.x, f.y) || hazardImmune(f, o.k)) continue;
      const H = HAZARDS[o.k];
      if (o.k === 'crack') {
        f.hzCd = f.hzCd || {}; if ((f.hzCd[o.id] || 0) > m.t) continue; f.hzCd[o.id] = m.t + 2.5;
        const dmg = Math.max(1, Math.round(f.maxHp * H.fall)); f.hp = Math.max(0, f.hp - dmg); f.recT = Math.max(f.recT, 0.7); f.hurtT = 0.35;
        const [nx, ny] = norm(f.x - o.x, f.y - o.y || 1); f.vx += nx * 240; f.vy += ny * 240;
        events.push({ type: 'hazard', side: f.side, k: 'crack', damage: dmg, x: Math.round(f.x), y: Math.round(f.y), label: H.label });
      } else {
        f.hzSlow = Math.min(f.hzSlow, H.slow); f.hzAcc = (f.hzAcc || 0) + f.maxHp * H.dps * dt;
        if (f.hzAcc >= 3) { const dmg = Math.floor(f.hzAcc); f.hzAcc -= dmg; f.hp = Math.max(0, f.hp - dmg); f.hurtT = 0.2;
          events.push({ type: 'hazard', side: f.side, k: o.k, damage: dmg, x: Math.round(f.x), y: Math.round(f.y), label: H.label }); }
      }
    }
  }
}
// Overall pace: lower = slower battles. Applied to movement, dashes and projectile speed.
export const PACE = 0.8;
// Whole-game speed: every timer, move and animation runs at 0.7x real time (the round clock stays real).
export const GAME_SPEED = 0.47; // 0.75x of the previous 0.63 pace (easier to follow)
// Walking and dashing run faster than the rest of the game (0.9 vs 0.63), so players can dodge shots.
export const MOVE_SPEED = 0.675; // 0.75x as well; still faster than the rest so dodging works
// Squad battles (six Monstars at once) run a little slower so the player can follow everything.
export const SQUAD_PACE = 1; // the whole game now runs at the slower squad pace
const MV = MOVE_SPEED / GAME_SPEED;
// All damage is 30% lower than the base formula, so battles last most of the minute.
export const DAMAGE_SCALE = 0.7;
export const ARENA_COUNT = 5; // 0 Thunderstorm Citadel (lightning), 1 Inferno Rift (lava), 2 Earthquake Dominion (quakes), 3 Frozen Abyss (ice spikes), 4 Tempest Coast (tornado)
// What a power does to the Monstar it hits (special moves always, basic moves 15% of the time).
// stop = can't move, act = can't attack, slow = speed multiplier, dot = % max HP per second, lift = carried around in the air.
// The four starter Element Masters: a charged blast (held at least 30% of the way) fires twice as many shots
const TWIN_CHARGE = new Set(['Terrok', 'Zephar', 'Tydal', 'Ignar', 'Terra', 'Pyra', 'Zephyria', 'Nexus', 'Vulkar', 'Karnolith', 'Aeralon', 'Obsidian Nexus', 'ANU', 'Jachin', 'Boaz', 'God Particle']); // + the Quartet and the Ultimate Warriors
export const STATUS = Object.freeze({
  paralyze: { label: 'PARALYZED', dur: 1.8, slow: 0.35, fail: 0.4 },
  freeze: { label: 'FROZEN', dur: 1.3, stop: true, act: true },
  burn: { label: 'BURNED', dur: 3.5, dot: 0.02 },
  poison: { label: 'POISONED', dur: 4.5, dot: 0.022, slow: 0.85 },
  root: { label: 'ENTANGLED', dur: 1.6, stop: true },
  stun: { label: 'STUNNED', dur: 1.1, stop: true, act: true },
  confuse: { label: 'CONFUSED', dur: 2.6, confuse: true },
  lift: { label: 'LEVITATED', dur: 1.7, stop: true, act: true, lift: true },
  whirl: { label: 'TORNADO!', dur: 1.5, stop: true, act: true, lift: true }, // spun up by a tornado, then slammed down
  daze: { label: 'DAZED', dur: 1.7, stop: true, act: true },
  soak: { label: 'SWEPT AWAY', dur: 1.5, slow: 0.55, push: 1.8 },
  dazzle: { label: 'DAZZLED', dur: 2.0, slow: 0.7, fail: 0.25 },
  weaken: { label: 'CURSED', dur: 3.5, out: 0.65 },     // Anunnaki curse: deals 35% less damage
  mark: { label: 'WATCHED', dur: 3.5, in: 1.25 },       // Watcher's gaze: takes 25% more damage
  mass: { label: 'CRUSHING MASS', dur: 3.0, slow: 0.3, in: 1.18 }, // God Particle: given crushing mass, it can barely move and takes 18% more damage
  trance: { label: 'ENTRANCED', dur: 2.2, stop: true, act: true, in: 1.2 }, // Boaz: held floating in a trance, helpless, takes 20% more damage
});
export const TYPE_STATUS = Object.freeze({ SPARK: 'paralyze', FROST: 'freeze', EMBER: 'burn', DRACO: 'burn', VENOM: 'poison', GROVE: 'root',
  STONE: 'stun', STEEL: 'stun', SHADE: 'confuse', PSYCHIC: 'lift', TIDE: 'soak', GALE: 'soak', ASTRAL: 'dazzle', ANCIENT: 'weaken', WATCHER: 'mark' });
export const ULT_GAIN = 1.0; // ULT meter per point of damage dealt (and 0.6 per point taken); a full meter powers up the next special
export const BATTLE_HP = 1.3; // battle HP multiplier so a fight lasts close to the full minute
export const PICKUP = Object.freeze({ every: 14, heal: 0.2, r: 34, life: 12 });
export const BOUNDS = Object.freeze({ x0: 60, x1: 900, y0: 150, y1: 500 });
export const EXP_RULES = Object.freeze({ perDamage: 1.2, critBonus: 1.5, koBonus: 40, finishBonus: 15 });

export const STYLES = Object.freeze({
  projectile: { cd: 0.6, cost: 0, power: 9, speed: 520 * PACE, r: 12, life: 1.15 / PACE },
  bolt: { cd: 0.78, cost: 0, power: 9, range: 420, width: 26, hitAt: 0.08, dur: 0.22 },
  whip: { cd: 0.66, cost: 0, power: 11, range: 220, width: 34, hitAt: 0.12, dur: 0.3 },
  cone: { cd: 5, cost: 40, power: 6, range: 230, angle: 0.5, dur: 0.95, tick: 0.19, root: true },
  beam: { cd: 5, cost: 40, power: 25, range: 640, width: 44, hitAt: 0.42, dur: 0.85, root: true },
  strike: { cd: 5, cost: 40, power: 25, range: 460, radius: 74, hitAt: 0.6, dur: 1.0 },
  levitate: { cd: 5.5, cost: 45, power: 9, dur: 1.5, throws: [0.7, 0.86, 1.02], boltAt: 1.22, boltPower: 11, range: 560, root: true },
  debris: { power: 9, speed: 720 * PACE, r: 16, life: 0.9 / PACE },
});

const MOTION = {
  pounce: { speed: 1.0, keep: 1.0, flip: 0.9, dash: 0.035, pause: 0.35 },
  dart: { speed: 1.15, keep: 1.1, flip: 0.35, dash: 0.05, pause: 0 },
  glide: { speed: 0.95, keep: 1.05, flip: 2.2, dash: 0.012, pause: 0, wave: true },
  stomp: { speed: 0.75, keep: 0.8, flip: 2.5, dash: 0.006, pause: 0.25 },
  blink: { speed: 0.85, keep: 1.1, flip: 1.2, dash: 0, pause: 0.1, blink: 0.012 },
  skate: { speed: 1.05, keep: 1.0, flip: 1.6, dash: 0.015, pause: 0, slide: true },
  prance: { speed: 1.0, keep: 1.0, flip: 0.8, dash: 0.02, pause: 0.12, wave: true },
  charge: { speed: 1.05, keep: 0.6, flip: 1.4, dash: 0.03, pause: 0.2, rush: true },
  hover: { speed: 0.9, keep: 1.15, flip: 1.8, dash: 0.015, pause: 0, wave: true, float: true },
};
const PREFERRED_RANGE = { whip: 170, cone: 200, bolt: 320, projectile: 300 };

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function norm(x, y) { const d = Math.hypot(x, y); return d > 1e-6 ? [x / d, y / d] : [0, 0]; }
function segDist(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1, vy = y2 - y1, L = vx * vx + vy * vy || 1;
  const t = clamp(((px - x1) * vx + (py - y1) * vy) / L, 0, 1);
  return Math.hypot(px - (x1 + vx * t), py - (y1 + vy * t));
}

export function sanitizeInput(i = {}) {
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  let mx = clamp(num(i.mx), -1, 1), my = clamp(num(i.my), -1, 1);
  const m = Math.hypot(mx, my); if (m > 1) { mx /= m; my /= m; }
  const [ax, ay] = norm(num(i.ax), num(i.ay));
  const sw = Number.isInteger(i.sw) && i.sw >= 0 && i.sw < 3 ? i.sw : -1; // 3v3: switch to team slot
  return { mx, my, ax, ay, atk: !!i.atk, sp: !!i.sp, dash: !!i.dash, guard: !!i.guard, mega: !!i.mega, asc: !!i.asc, orb: !!i.orb, sw };
}

/**
 * Battle forms (the Chosen One): every match starts in his natural (base) form. Each time he deals damage worth
 * BATTLE_FORM_STEP of the rival's max HP he transforms into his next form, up to the form his level has unlocked
 * (stageFor(level)). Each form adds BATTLE_FORM_DMG damage and BATTLE_FORM_SPD speed. The next match starts over in base form.
 */
export const BATTLE_FORM_STEP = 0.15, BATTLE_FORM_DMG = 0.06, BATTLE_FORM_SPD = 0.03;
function powerUp(f, foe, damage, events) {
  if (f.bf >= stageFor(f.level).id) return; // his level sets the highest form he can reach (a level-up mid-fight raises it)
  f.bfDmg += damage;
  if (f.bfDmg < foe.maxHp * BATTLE_FORM_STEP) return;
  f.bfDmg = 0; f.bf++; f.iframes = Math.max(f.iframes, 0.7); f.energy = 100; f.trT = 0.9;
  events.push({ type: 'transform', side: f.side, form: f.bf, name: f.mon?.species?.forms?.[f.bf] || 'Form ' + f.bf });
}
function makeFighter(monstar, side, teamMax = 0) {
  const s = monstar.stats, sp = monstar.species;
  return {
    sg: stageFor(monstar.level).id, shield: monstar.traits?.shield ?? 70, side, teamMax: Math.round((teamMax || s.hp) * BATTLE_HP), mon: monstar, speciesId: sp.id, charger: CHARGERS.has(sp.name), chg: 0, type: monstar.type, mods: monstar.cls.mods, stats: s,
    styles: { basic: sp.basicStyle || 'projectile', special: (monstar.kit || sp.kit)?.special?.style || monstar.specialStyle || sp.specialStyle || 'beam' }, kit: monstar.kit || sp.kit, burstT: 0, guardKind: null,
    motion: MOTION[sp.motion] ? sp.motion : 'pounce',
    level: monstar.level, exp: monstar.exp, expGained: 0, cap: monstar.cap ?? null,
    x: side === 0 ? 170 : ARENA.w - 170, y: ARENA.h / 2 + 20, vx: 0, vy: 0,
    fx: side === 0 ? 1 : -1, fy: 0, hp: Math.round(s.hp * BATTLE_HP), maxHp: Math.round(s.hp * BATTLE_HP), energy: 100,
    orb: 0, cd: { basic: 0, special: 1.5, dash: 0, guard: 0, asc: 4 }, aura: !!sp.aura, asc: 0, ascT: 0, bf: 0, bfDmg: 0, bfOn: !!sp.battleForms, iframes: 0, dashT: 0, dvx: 0, dvy: 0, guardT: 0,
    rootT: 0, castT: 9, castKind: null, hurtT: 0, moving: false, blinkT: 0, levT: 0, recT: 0, status: null, ult: 0, ultOn: false,
    auto: { t: 0, strafe: side ? -1 : 1, pause: 0, slide: [0, 0], phase: side * 1.7 },
    input: sanitizeInput(), hits: 0, actions: 0,
  };
}

/** 1v1: pass two Monstars. 3v3: pass two arrays of up to three; the next one comes in when one faints.
 *  Squad (opts.squad): all three of each team fight at once; each side controls one and can switch control,
 *  the others move and attack on their own. */
export function createMatch(monstarA, monstarB, opts = {}) {
  const teams = [monstarA, monstarB].map(x => (Array.isArray(x) ? x.slice(0, 3) : [x]));
  const teamMax = teams.map(t => t.reduce((n, mo) => n + mo.stats.hp, 0));
  const squad = !!opts.squad && (teams[0].length > 1 || teams[1].length > 1); // Boss Arena: 1v2 / 2v2 / 3v2 are squad matches too
  const fighters = [makeFighter(teams[0][0], 0, teamMax[0]), makeFighter(teams[1][0], 1, teamMax[1])];
  const roster = teams.map((t, side) => t.map((mo, i) => (i === 0 ? fighters[side] : squad ? makeFighter(mo, side, teamMax[side]) : null)));
  if (squad) for (const side of [0, 1]) roster[side].forEach((f, i) => { f.y = ARENA.h / 2 + 20 + [0, -120, 120][i]; f.x += i ? (side ? 60 : -60) : 0; f.slot = i; f.mem = {}; });
  if (opts.boss) { // Boss Arena: the bosses fight at full strength (online together: more HP for every extra player)
    for (const f of roster[1]) { if (!f) continue; f.mem = { hard: true, level: 'hard' }; const k = opts.boss.hp || 1; f.maxHp = Math.round(f.maxHp * k); f.hp = f.maxHp; f.teamMax = Math.round(f.teamMax * k); }
    teamMax[1] = Math.round(teamMax[1] * (opts.boss.hp || 1));
    (opts.boss.humans || []).forEach(slot => { if (roster[0][slot]) roster[0][slot].human = true; }); }
  const arena = fighters.some(f => SPECIES[f.speciesId]?.god) ? (fighters[0].speciesId + fighters[1].speciesId) % 2 : (opts.arena ?? 0) % ARENA_COUNT;
  return { t: 0, over: false, winner: null, reason: null, auto: opts.auto !== false, arena, /* the Watcher Gods fight in the Thunderstorm Citadel or the Inferno Rift */ squad, pace: squad ? SQUAD_PACE : 1,
    teams, teamMax, roster, slot: [0, 0], swCd: [0, 0],
    limit: teams[0].length > 1 || teams[1].length > 1 ? 150 : ARENA.roundSeconds, fighters, projectiles: [], effects: [], nextId: 1, finished: false, pickups: [], nextPickup: PICKUP.every, cpu: opts.cpu || null,
    intro: opts.intro ? INTRO_SECONDS : 0, ...arenaLayout(opts, fighters, roster, arena) }; // Monstars teleport in as soul orbs first: nothing moves until they land
}
function arenaLayout(opts, fighters, roster, arena = 0) {
  // real fights (server and app, which pass `intro`) get a random layout; bare simulations keep the two classic rocks
  const layout = opts.layout === false ? null : opts.layout || (opts.intro ? makeLayout(Math.random, arena) : null);
  if (!layout) return { layout: null, cracks: [], quakeT: Infinity };
  for (const f of [...fighters, ...roster.flat().filter(Boolean)]) f.walls = layout.wl;
  return { layout, cracks: [], quakeT: arena === 2 ? 6 + Math.random() * 4 : Infinity, strikeT: arena === 0 ? 3 : Infinity, twisterT: arena === 4 ? 5 : Infinity };
}
const alive = (m, side, i) => { const f = m.roster[side][i]; return !f || f.hp > 0; };
/** Everyone fighting right now: both active Monstars, or in a squad match every Monstar still standing. */
const onField = m => (m.squad ? m.roster.flat().filter(f => f && f.hp > 0) : m.fighters);
/** The rival a Monstar fights: the other active one, or in a squad match the nearest rival still standing. */
function foeOf(m, f) {
  if (!m.squad) return m.fighters[1 - f.side];
  let best = null, bd = Infinity;
  for (const o of m.roster[1 - f.side]) if (o.hp > 0) { const d = Math.hypot(o.x - f.x, o.y - f.y); if (d < bd) { bd = d; best = o; } }
  return best || m.fighters[1 - f.side];
}
const rivalsOf = (m, side) => (m.squad ? m.roster[1 - side].filter(f => f.hp > 0) : [m.fighters[1 - side]]);
function switchIn(m, side, slot, events, reason) {
  const old = m.fighters[side];
  if (m.squad) { const nf = m.roster[side][slot]; nf.input = old.input; old.input = sanitizeInput(); m.fighters[side] = nf; m.slot[side] = slot; m.swCd[side] = 0.4;
    events.push({ type: 'switch', side, slot, speciesId: nf.speciesId, reason, control: true }); return; }
  const nf = (m.roster[side][slot] ||= makeFighter(m.teams[side][slot], side, m.teamMax[side]));
  if (m.layout) nf.walls = m.layout.wl;
  nf.x = old.x; nf.y = old.y; nf.vx = nf.vy = 0; nf.iframes = Math.max(nf.iframes, 1.0); nf.input = old.input; nf.castT = 9;
  if (reason === 'faint') nf.x = side === 0 ? 170 : ARENA.w - 170;
  m.fighters[side] = nf; m.slot[side] = slot; m.swCd[side] = 3;
  events.push({ type: 'switch', side, slot, speciesId: nf.speciesId, reason });
}
function updatePickups(m, dt, events) {
  m.nextPickup -= dt;
  if (m.nextPickup <= 0 && m.pickups.length < 1) {
    m.nextPickup = PICKUP.every;
    let x, y, tries = 0;
    do { x = BOUNDS.x0 + 80 + Math.random() * (BOUNDS.x1 - BOUNDS.x0 - 160); y = BOUNDS.y0 + 40 + Math.random() * (BOUNDS.y1 - BOUNDS.y0 - 80); }
    while (tries++ < 20 && (m.layout ? wallAt(m.layout.wl, x, y, 50) || m.layout.hz.some(o => inPatch({ ...o, rx: o.rx + 40, ry: o.ry + 40 }, x, y)) : ARENA.rocks.some(r => Math.hypot(r.x - x, r.y - y) < r.r + 50)));
    m.pickups.push({ id: m.nextId++, x, y, life: PICKUP.life, k: 'heal' });
  }
  for (const p of m.pickups) {
    p.life -= dt;
    for (const f of onField(m)) if (p.life > 0 && f.hp > 0 && Math.hypot(f.x - p.x, f.y - p.y) < PICKUP.r + ARENA.radius) {
      const heal = Math.round(f.maxHp * PICKUP.heal); f.hp = Math.min(f.maxHp, f.hp + heal); p.life = 0;
      events.push({ type: 'pickup', side: f.side, k: 'heal', amount: heal, x: p.x, y: p.y });
    }
  }
  m.pickups = m.pickups.filter(p => p.life > 0);
}
// ---------- unique dash, guard and Mega Shot abilities ----------
function doDash(m, f, foe, mx, my, events) {
  const k = f.kit?.dash.kind || 'dash', [dx, dy] = (mx || my) ? norm(mx, my) : [f.fx, f.fy];
  f.cd.dash = (f.kit?.dash.cd ?? 1.6) * f.mods.dashCd * (f.sg >= 2 ? 0.8 : 1); f.actions++; f.dashKind = k; f.dashHit = false;
  events.push({ type: 'dash', side: f.side, k, name: f.kit?.dash.name });
  if (k === 'blink') { f.x += dx * 170 * (f.kit.dash.dist); f.y += dy * 120 * (f.kit.dash.dist); f.iframes = 0.3; f.blinkT = 0.35; collide(f); f.dashKind = null; return; }
  if (k === 'shadow') { const [bx, by] = norm(foe.x - f.x, foe.y - f.y); f.x = foe.x + bx * 70; f.y = foe.y + by * 40; f.iframes = 0.3; f.blinkT = 0.35; collide(f); f.dashKind = null; return; }
  if (k === 'burst') { f.burstT = 1.4 * f.kit.dash.dist; f.dashKind = null; return; }
  f.dashT = k === 'leap' ? 0.34 : 0.18; f.iframes = k === 'phase' ? 0.65 : k === 'leap' ? 0.4 : 0.28; f.dvx = dx; f.dvy = dy;
  if (k === 'mend') f.hp = Math.min(f.maxHp, f.hp + f.maxHp * 0.05);
}
function dashTick(m, f, foe, events) {
  const d = Math.hypot(foe.x - f.x, foe.y - f.y);
  if (f.dashKind === 'charge' && !f.dashHit && d < 70) { f.dashHit = true; const [nx, ny] = norm(foe.x - f.x, foe.y - f.y); land(m, f, foe, 'basic', 'whip', events, nx, ny, 260, 9); }
  if (f.dashKind === 'trail' && !f.dashHit && d < 90) { f.dashHit = true; const sk = TYPE_STATUS[f.type]; if (sk) applyStatus(m, foe, sk, f, events, 0.7); }
}
function dashEnd(m, f, foe, events) {
  const k = f.dashKind; f.dashKind = null;
  if (k === 'leap' || k === 'shock') {
    const d = Math.hypot(foe.x - f.x, foe.y - f.y); events.push({ type: 'quake', side: f.side, x: f.x, y: f.y });
    if (d < (k === 'shock' ? 130 : 90)) { const [nx, ny] = norm(foe.x - f.x, foe.y - f.y); if (k === 'leap') land(m, f, foe, 'basic', 'strike', events, nx, ny, 160, 7); else { foe.vx += nx * 420 * foe.mods.knockback; foe.vy += ny * 420 * foe.mods.knockback; } }
  }
}
function doGuard(m, f, foe, events) {
  const k = f.kit?.guard.kind || 'shield', t = f.kit?.guard.time ?? 1;
  f.energy -= 20; f.cd.guard = f.kit?.guard.cd ?? 6; f.actions++; f.guardKind = k;
  f.guardT = 1.2 * f.mods.guardTime * t * (k === 'fortress' ? 2 : k === 'evade' ? 0.6 : 1) * (f.sg >= 4 ? 1.4 : 1);
  if (k === 'evade') f.iframes = Math.max(f.iframes, f.guardT);
  if (k === 'barrier') { const d = Math.hypot(foe.x - f.x, foe.y - f.y); if (d < 200) { const [nx, ny] = norm(foe.x - f.x, foe.y - f.y); foe.vx += nx * 520 * foe.mods.knockback; foe.vy += ny * 520 * foe.mods.knockback; } }
  events.push({ type: 'guard', side: f.side, k, name: f.kit?.guard.name });
}
// The Spirit Orb: every Monstar has an orb of ancient, living intelligence hovering beside it, crackling with charge. It fills up
// over the fight (faster as you land blows); released, it flies at the rival and bursts with the Monstar's own element:
// always a critical hit, with that element's effect.
export const ORB_WORD = { EMBER: 'Inferno', TIDE: 'Abyss', GROVE: 'Wildroot', SPARK: 'Thunder', SHADE: 'Void', STONE: 'Titan', FROST: 'Glacier', ASTRAL: 'Starfire', PSYCHIC: 'Mindstorm',
  VENOM: 'Plague', STEEL: 'Forge', GALE: 'Tempest', DRACO: 'Dragon', ANCIENT: 'Elder', WATCHER: 'Oracle' };
export const orbName = type => `Spirit Orb: ${ORB_WORD[type] || 'Aether'} Surge`;
function orbBlast(m, f, foe, events) {
  f.castT = 0; f.castKind = 'special'; f.actions++;
  const P = 34 * (1 + (f.level - 1) * 0.01), sk = TYPE_STATUS[f.type];
  events.push({ type: 'orb', side: f.side, name: orbName(f.type), x: Math.round(f.x), y: Math.round(f.y) });
  m.effects.push({ id: m.nextId++, owner: f.side, by: f, kind: 'special', style: 'strike', type: f.type, sid: f.speciesId, x: f.x, y: f.y, dx: f.fx, dy: f.fy,
    gx: foe.x, gy: foe.y, t: 0.25, dur: STYLES.strike.dur, hit: false, nextTick: 0, thrown: 0, bolted: false, pw: P, rad: 135, track: true, trackRate: 6, ob: 1, crit: true,
    then: (v, ev) => { if (sk && v.hp > 0) applyStatus(m, v, sk, f, ev, 1.2); } });
}
function megaShot(m, f, foe, events) {
  const g = f.kit?.mega || { kind: 'nova', power: 1, size: 1 }, P = 30 * g.power * (f.sg >= 5 ? 1.35 : 1), sz = g.size, k = g.kind;
  f.castT = 0; f.castKind = 'special'; f.actions++;
  events.push({ type: 'mega', side: f.side, k, name: g.name });
  const fx = (x, y, style, extra = {}) => { const S = STYLES[style]; m.effects.push({ id: m.nextId++, owner: f.side, by: f, kind: 'special', style, type: f.type, sid: f.speciesId, x: f.x, y: f.y, dx: f.fx, dy: f.fy,
    gx: clamp(x, 40, ARENA.w - 40), gy: clamp(y, BOUNDS.y0, BOUNDS.y1), t: 0, dur: S.dur, hit: false, nextTick: 0, thrown: 0, bolted: false, pw: P, mega: true, ...extra }); };
  if (k === 'barrage') { for (let i = 0; i < 7; i++) { const a = Math.atan2(f.fy, f.fx) + (i - 3) * 0.16, sp = STYLES.projectile.speed * 1.1;
    m.projectiles.push({ id: m.nextId++, owner: f.side, by: f, kind: 'special', style: 'projectile', type: f.type, sid: f.speciesId, x: f.x + Math.cos(a) * 36, y: f.y + Math.sin(a) * 36, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 16, life: 1.4, hitDone: false, missDone: false, pw: P * 0.38, homing: true }); } }
  else if (k === 'bigbang') { // God Particle's Big Bang: all light collapses to one point on the rival, then a new universe bursts out of it
    const sx = foe.x, sy = foe.y; events.push({ type: 'bigbang', side: f.side, x: Math.round(sx), y: Math.round(sy) });
    fx(sx, sy, 'strike', { t: -0.55, rad: 230 * sz, pw: P * 1.15, track: true, trackRate: 3, crit: true, bb: 1,
      then: (v, ev) => { if (v.hp > 0) applyStatus(m, v, 'stun', f, ev, 1.3); } });
    fx(f.x, f.y, 'strike', { t: -0.55, rad: 1, pw: 0, selfHeal: 0.2 }); }
  else if (k === 'skybreak') { // Jachin's Skybreak Edict: a storm of wind and gold feathers bursts out of him and hurls every rival away, blinded
    events.push({ type: 'skybreak', side: f.side, x: Math.round(f.x), y: Math.round(f.y) });
    for (const v of rivalsOf(m, f.side)) { const d = Math.hypot(v.x - f.x, v.y - f.y); if (d > 380 * sz) continue;
      const [nx, ny] = norm(v.x - f.x || 1, v.y - f.y); if (land(m, f, v, 'special', 'strike', events, nx, ny, 720, P * (1.05 - d / (380 * sz) * 0.35)) && v.hp > 0) applyStatus(m, v, 'dazzle', f, events, 1.3); } }
  else if (k === 'gravestar') { // Boaz's Gravestar Dominion: a violet-gold star pulls every rival in and holds them in a trance while he attacks, then collapses into a shockwave
    const sx = clamp(f.x + f.fx * 120, 60, ARENA.w - 60), sy = clamp(f.y + f.fy * 70, BOUNDS.y0, BOUNDS.y1);
    events.push({ type: 'gravestar', side: f.side, x: Math.round(sx), y: Math.round(sy) });
    for (const v of rivalsOf(m, f.side)) { if (v.iframes > 0 || Math.hypot(v.x - sx, v.y - sy) > 460 * sz) continue;
      v.tranceImm = 0; applyStatus(m, v, 'trance', f, events, 1.2); if (v.status?.k === 'trance') Object.assign(v.status, { px: sx, py: sy }); }
    fx(sx, sy, 'strike', { t: -1.95, rad: 150 * sz, pw: P * 0.85, gs: 1 }); }
  else if (k === 'summon') { // ANU calls up a titan: it walks the arena beside him and attacks the rival while he keeps fighting
    (m.summons ||= []).push({ side: f.side, by: f, sid: g.summonSid ?? f.speciesId, x: clamp(f.x - f.fx * 70, 60, ARENA.w - 60), y: clamp(f.y + 60, BOUNDS.y0, BOUNDS.y1), fx: f.fx || 1, fy: 0, mv: false, ct: 9, cd: 0.8, life: g.time || 12, pw: P * (g.each || 0.4) });
    events.push({ type: 'summon', side: f.side }); }
  else if (k === 'clones') { // Replicator Protocol: three duplicates appear around the caster; all four attack with a power attack at the same time
    const base = Math.atan2(f.fy, f.fx), spots = [{ x: f.x, y: f.y }], offs = [[-70, -85], [-70, 85], [-120, 0], [-150, -150], [-150, 150]].slice(0, f.kit?.mega?.count || 3); // Obsidian Legion: four copies
    for (const [ox, oy] of offs) { const c = Math.cos(base), sn = Math.sin(base); spots.push({ x: clamp(f.x + ox * c - oy * sn, 40, ARENA.w - 40), y: clamp(f.y + ox * sn + oy * c, BOUNDS.y0, BOUNDS.y1) }); }
    events.push({ type: 'clones', side: f.side, sid: f.speciesId, pts: spots.slice(1).map(q => ({ x: Math.round(q.x), y: Math.round(q.y) })) });
    const look = f.kit?.special?.look || f.kit?.basic?.look, grp = m.nextId++;
    spots.forEach((q, n) => { for (let i = 0; i < 2; i++) { const a = Math.atan2(foe.y - q.y, foe.x - q.x) + (i - 0.5) * 0.22, sp = STYLES.projectile.speed * 1.05;
      m.projectiles.push({ id: m.nextId++, owner: f.side, by: f, kind: 'special', style: 'projectile', type: f.type, sid: f.speciesId, x: q.x + Math.cos(a) * 30, y: q.y + Math.sin(a) * 30, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 17, life: 1.6, hitDone: false, missDone: false, pw: P * (f.kit?.mega?.each || 0.3), homing: true, turn: 3.4, look, onHit: f.kit?.basic?.status, grp }); } }); }
  else if (k === 'lightning') { // Storm Orbs: 7 homing lightning balls, launched one after another; the first hit stuns
    const grp = m.nextId++;
    for (let i = 0; i < 7; i++) { const a = Math.atan2(f.fy, f.fx) + (i - 3) * 0.3, sp = STYLES.projectile.speed * 0.95;
      m.projectiles.push({ id: m.nextId++, owner: f.side, by: f, kind: 'special', style: 'projectile', type: f.type, sid: f.speciesId, x: f.x + Math.cos(a) * 30, y: f.y + Math.sin(a) * 30 - 20,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 15, life: 1.9, hitDone: false, missDone: false, pw: P * 0.3, homing: true, turn: 4.0, lt: 1, grp, wait: i * 0.16, ox: Math.cos(a) * 30, oy: Math.sin(a) * 30 - 20 }); } }
  else if (k === 'thunderstrike') { // Sky Splitter: 6 lightning strikes from the sky that chase the rival; the first one stuns
    const grp = m.nextId++; m.zapped ||= {};
    const stun = (v, ev) => { if (!m.zapped[grp]) { m.zapped[grp] = 1; applyStatus(m, v, 'stun', f, ev, 0.35); } else ev.push({ type: 'status', side: v.side, k: 'paralyze', label: 'ZAP!' }); };
    for (let i = 0; i < 6; i++) fx(foe.x + (Math.random() - 0.5) * 60, foe.y + (Math.random() - 0.5) * 40, 'strike', { t: -i * 0.24, rad: 62, pw: P * 0.32, track: true, ls: 1, then: stun }); }
  else if (k === 'tornado') { // Tornado Gust: grabs every rival, spins them up, slams them down (damage) and leaves them dazed
    for (const v of rivalsOf(m, f.side)) {
      if (v.iframes > 0) { events.push({ type: 'miss', attacker: f.side, victim: v.side, style: 'strike' }); continue; }
      applyStatus(m, v, 'whirl', f, events, sz); Object.assign(v.status, { noHold: true, slam: P * 0.75, by: f });
      m.effects.push({ id: m.nextId++, owner: f.side, by: f, kind: 'special', style: 'strike', type: f.type, sid: f.speciesId, x: v.x, y: v.y, dx: 0, dy: 0, gx: v.x, gy: v.y, t: 0, dur: STATUS.whirl.dur * sz, hit: true, nextTick: 0, thrown: 0, bolted: false, tw: 1, follow: v });
    } }
  else if (k === 'hailstorm') { // Hailstorm: 6 waves of sharp ice over a big area; each freezes and takes 5% HP (30% in all)
    const cx = foe.x, cy = foe.y;
    for (let i = 0; i < 6; i++) fx(cx, cy, 'strike', { t: -i * 0.22, rad: 200 * sz, frac: 0.05, hs: 1, track: true, trackRate: 2.4, then: (v, ev) => applyStatus(m, v, 'freeze', f, ev, 0.7) }); }
  else if (k === 'boulderstorm') { // Boulder Storm: 7 boulders rain around the rival over a big area; rivals hit are dazed at the end
    const grp = m.nextId++; m.stormHit ||= {};
    for (let i = 0; i < 7; i++) { const a = Math.random() * 6.283, d = Math.random() * 120 * sz;
      fx(foe.x + Math.cos(a) * d, foe.y + Math.sin(a) * d * 0.7, 'strike', { t: -i * 0.2, rad: 72, pw: P * 0.14, bs: 1, grp, endDaze: i === 6 ? grp : null, track: true, trackRate: 2.6, ox: Math.cos(a) * d * 0.45, oy: Math.sin(a) * d * 0.3 }); } }
  else if (k === 'stormdrain') { // Soul Storm: 7 lightning strikes rain over a big area; 45% of the damage heals the caster
    for (let i = 0; i < 7; i++) { const a = Math.random() * 6.283, d = Math.random() * 90 * sz;
      fx(foe.x + Math.cos(a) * d, foe.y + Math.sin(a) * d * 0.7, 'strike', { t: -i * 0.18, rad: 110 * sz, pw: P * 0.19, ls: 1, track: true, heal: 0.45 }); } }
  else if (k === 'omnistorm') { // COVO / COVA Five Element Storm: wind grab, fire gust, lightning, hail, ice wave (12% each = 60%), then a bolt heals the caster 10%
    for (const v of rivalsOf(m, f.side)) {
      if (v.iframes > 0) continue;
      applyStatus(m, v, 'whirl', f, events, 0.7); Object.assign(v.status, { noHold: true });
      m.effects.push({ id: m.nextId++, owner: f.side, by: f, kind: 'special', style: 'strike', type: f.type, sid: f.speciesId, x: v.x, y: v.y, dx: 0, dy: 0, gx: v.x, gy: v.y, t: 0, dur: STATUS.whirl.dur * 0.7, hit: true, nextTick: 0, thrown: 0, bolted: false, tw: 1, follow: v });
    }
    const big = 120 * sz;
    fx(foe.x, foe.y, 'strike', { t: -0.15, rad: big, frac: 0.12, fg: 1, track: true, trackRate: 3 });                                           // fire gust
    fx(foe.x, foe.y, 'strike', { t: -0.45, rad: big * 0.7, frac: 0.12, ls: 1, track: true, trackRate: 3.2 });                                   // lightning strike
    fx(foe.x, foe.y, 'strike', { t: -0.95, rad: big * 1.3, frac: 0.12, hs: 1, track: true, trackRate: 2.6, then: (v, ev) => applyStatus(m, v, 'freeze', f, ev, 0.6) }); // hail
    fx(foe.x, foe.y, 'strike', { t: -1.25, rad: big * 1.1, frac: 0.12, ls: 1, track: true, trackRate: 3.2, then: (v, ev) => applyStatus(m, v, 'stun', f, ev, 0.4) });  // second bolt
    fx(foe.x, foe.y, 'strike', { t: -1.55, rad: big * 1.2, frac: 0.12, iw: 1, track: true, trackRate: 2.6, then: (v, ev) => applyStatus(m, v, 'freeze', f, ev, 0.9) }); // ice wave freezes
    fx(f.x, f.y, 'strike', { t: -1.85, rad: 50, selfHeal: 0.10, hb: 1, stick: f });                                                             // the bolt comes back: +10% HP
  }
  else if (k === 'nova') fx(f.x, f.y, 'strike', { rad: 170 * sz, t: 0.25 });
  else if (k === 'meteors') for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.4; fx(foe.x + Math.cos(a) * 60 * sz * (i ? 1 : 0), foe.y + Math.sin(a) * 40 * sz * (i ? 1 : 0), 'strike', { t: -i * 0.22, pw: P * 0.45, rad: 70 }); }
  else if (k === 'vortex') { const [nx, ny] = norm(f.x - foe.x, f.y - foe.y); foe.vx += nx * 600 * Math.max(0.3, foe.mods.knockback); foe.vy += ny * 600 * Math.max(0.3, foe.mods.knockback); fx(f.x + f.fx * 90, f.y + f.fy * 60, 'strike', { rad: 130 * sz }); }
  else if (k === 'chain') for (let i = 0; i < 3; i++) fx(foe.x, foe.y, 'bolt', { t: -i * 0.3, pw: P * 0.4, reach: 1.4 });
  else if (k === 'lance') { fx(foe.x, foe.y, 'beam', { wid: 90 * sz, reach: 1.3 }); f.rootT = STYLES.beam.dur; }
  else if (k === 'freeze') fx(foe.x, foe.y, 'strike', { rad: 110 * sz, pw: P * 0.7, then: (v, ev) => applyStatus(m, v, 'freeze', f, ev, 1.6) });
  else if (k === 'drain') { fx(foe.x, foe.y, 'beam', { drain: true, pw: P * 0.85, wid: 60 * sz }); f.rootT = STYLES.beam.dur; }
  else if (k === 'pillars') { const [nx, ny] = norm(foe.x - f.x, foe.y - f.y); for (let i = 1; i <= 5; i++) fx(f.x + nx * i * 95 * sz, f.y + ny * i * 70 * sz, 'strike', { t: -i * 0.12, pw: P * 0.4, rad: 60 }); }
  else if (k === 'judgment') { applyStatus(m, foe, 'lift', f, events, 1); fx(foe.x, foe.y, 'strike', { t: -0.9, rad: 100 * sz, pw: P * 0.9 }); }
}
function teamHpFrac(m, side) { return m.roster[side].reduce((n, f, i) => n + (f ? f.hp : m.teams[side][i].stats.hp * BATTLE_HP), 0) / (m.teamMax[side] * BATTLE_HP); }

function collide(f) {
  const R = ARENA.radius;
  f.x = clamp(f.x, BOUNDS.x0, BOUNDS.x1); f.y = clamp(f.y, BOUNDS.y0, BOUNDS.y1);
  for (const r of f.walls || ARENA.rocks) {
    if (r.r) { const dx = f.x - r.x, dy = f.y - r.y, d = Math.hypot(dx, dy), min = r.r + R * 0.8;
      if (d < min && d > 0) { f.x = r.x + dx / d * min; f.y = r.y + dy / d * min; } continue; }
    const pad = R * 0.6, hw = r.w / 2 + pad, hh = r.h / 2 + pad, dx = f.x - r.x, dy = f.y - r.y; // fence: push out along the shorter side
    if (Math.abs(dx) < hw && Math.abs(dy) < hh) { if (hw - Math.abs(dx) < hh - Math.abs(dy)) f.x = r.x + Math.sign(dx || 1) * hw; else f.y = r.y + Math.sign(dy || 1) * hh; }
  }
}

// ---------- EXP and evolution ----------
function gainExp(m, f, amount, events) {
  if (amount <= 0) return;
  f.exp += amount; f.expGained += amount;
  while (f.level < MAX_LEVEL && (f.cap == null || f.level < f.cap) && f.exp >= expForLevel(f.level + 1)) { // (Raise: no higher than the levels raising has unlocked)
    const before = stageFor(f.level), ratio = f.hp / f.maxHp;
    f.level++;
    f.stats = statsAt(f.mon, f.level);
    f.maxHp = Math.round(f.stats.hp * BATTLE_HP); f.hp = Math.min(f.maxHp, f.maxHp * ratio); // no free heal on level-up: keeps the same share of HP
    const after = stageFor(f.level), evolved = after.id !== before.id; f.sg = after.id;
    if (SPECIES[f.speciesId]?.tiers && !f.mon.fusion) { f.kit = kitAt(SPECIES[f.speciesId], f.level); if (f.kit.special?.style) f.styles.special = f.kit.special.style; } // a stronger power takes over the same button
    if (evolved) { f.iframes = Math.max(f.iframes, 0.8); f.energy = 100; }
    events.push({ type: 'level', side: f.side, level: f.level, stage: after.name, stageId: after.id, evolved, perk: evolved ? STAGE_PERKS[after.id] : null });
  }
}
export function expProgress(f) { const base = expForLevel(f.level); return { into: f.exp - base, need: f.level >= MAX_LEVEL ? 1 : expToNext(f.level) }; }

function damageFor(att, vic, kind, style, powerOverride) {
  const A = kind === 'special' ? att.stats.spAttack : att.stats.attack;
  const D = kind === 'special' ? vic.stats.spDefense : vic.stats.defense;
  const eff = effectiveness(att.type, vic.type);
  const crit = !!att._crit || Math.random() < 0.08; // (a Spirit Orb blast is always critical)
  const kp = (powerOverride != null ? 1 : kind === 'special' ? att.kit?.special.power ?? 1 : kind === 'basic' ? att.kit?.basic.power ?? 1 : 1)
    * (kind === 'basic' && att.sg >= 1 ? 1.1 : 1) * (kind === 'special' && att.sg >= 3 ? 1.2 : 1); // evolution upgrades
  let d = (powerOverride ?? STYLES[style].power) * kp * (1 + (att.level - 1) * 0.03) * Math.sqrt(A / D) * eff * att.mods.damage * vic.mods.taken * DAMAGE_SCALE;
  if (kind === 'special' && att.ultOn) d *= 1.7;
  if (att.ascT > 0) d *= AURA_FORMS[att.asc].dmg; // Aura form
  if (att.bf) d *= 1 + BATTLE_FORM_DMG * att.bf; // battle form (the Chosen One)
  if (att.status) d *= STATUS[att.status.k].out || 1;
  if (vic.status) d *= STATUS[vic.status.k].in || 1;
  if (crit) d *= 1.5;
  if (vic.guardT > 0) d *= vic.guardKind === 'fortress' ? 0.1 : 0.25; // a guarded hit that gets through the shield is still mostly absorbed
  return { damage: Math.max(1, Math.round(d)), eff, crit };
}

function applyStatus(m, vic, k, att, events, mult = 1) {
  const S = STATUS[k];
  if (k !== 'trance' && vic.status?.k === 'trance' && vic.status.t > 0.2) return; // the trance holds until it ends
  if (k === 'trance') { if ((vic.tranceImm || 0) > m.t) return; vic.tranceImm = m.t + S.dur * mult + 2.5; } // never held in a trance back to back
  if (vic.status && vic.status.t > 0.4 && vic.status.k === k) { vic.status.t = Math.max(vic.status.t, S.dur * mult * 0.6); return; }
  vic.status = { k, t: S.dur * mult, max: S.dur * mult, src: att.side, ax: vic.x, ay: vic.y, ph: Math.random() * 6, acc: 0 };
  events.push({ type: 'status', side: vic.side, k, label: S.label });
}
// What each guard does when a hit meets it (blocked = the shield stopped the hit; amount = damage it would have done)
function guardReact(m, g, att, events, amount, leaked = false) {
  const k = g.guardKind;
  if (k === 'counter' && !leaked && g.cd.counter <= 0) { g.cd.counter = 0.8; const [nx, ny] = norm(att.x - g.x, att.y - g.y); land(m, g, att, 'basic', 'whip', events, nx, ny, 160, 10); }
  else if (k === 'thorns') { const dmg = Math.max(1, Math.round(amount * 0.45)); if (!leaked && att.iframes <= 0) { att.hp = Math.max(0, att.hp - dmg); events.push({ type: 'hit', attacker: g.side, victim: att.side, damage: dmg, kind: 'status', style: 'thorns', eff: 1, crit: false, exp: 0, victimMaxHp: att.teamMax || att.maxHp, lvl: g.level, atk: g.stats.defense, pw: 5 }); } }
  else if (k === 'absorb' && !leaked) { g.ult = Math.min(100, g.ult + 18); g.energy = Math.min(100, g.energy + 15); }
  else if (k === 'mirror' && !leaked) { const sk = TYPE_STATUS[g.type]; if (sk) applyStatus(m, att, sk, g, events); }
}
function land(m, att, vic, kind, style, events, dirx, diry, knock = 90, power, frac = 0) {
  if (vic.iframes > 0) { events.push({ type: 'miss', attacker: att.side, victim: vic.side, style }); return false; }
  // Shield up: blocked completely (no damage, no SOL, no status) with this Monstar's own shield chance
  if (vic.guardT > 0 && Math.random() * 100 < vic.shield + (vic.sg >= 4 ? 10 : 0)) {
    events.push({ type: 'blocked', attacker: att.side, victim: vic.side, style, shield: vic.shield, guard: vic.guardKind });
    guardReact(m, vic, att, events, damageFor(att, { ...vic, guardT: 0 }, kind, style, power).damage);
    return true;
  }
  if (vic.guardT > 0 && vic.guardKind !== 'shield' && vic.guardKind !== 'fortress') guardReact(m, vic, att, events, 0, true);
  let { damage, eff, crit } = damageFor(att, vic, kind, style, power);
  if (frac) { damage = Math.max(1, Math.round(vic.maxHp * frac)); crit = false; } // Hailstorm: a fixed share of the rival's HP
  vic.hp = Math.max(0, vic.hp - damage); att.hits++; vic.hurtT = 0.35;
  if (att.bfOn) powerUp(att, vic, damage, events); // the Chosen One rises through his forms as he fights
  att.orb = Math.min(100, (att.orb || 0) + damage * 0.12); // the Spirit Orb charges faster as you land blows
  const heavy = style === 'beam' || style === 'strike' || style === 'levitate' || crit;
  if (heavy) vic.recT = Math.max(vic.recT, 0.35); // "recovering": a short stagger after a big hit
  att.ult = Math.min(100, att.ult + damage * ULT_GAIN * (att.sg >= 5 ? 1.25 : 1)); vic.ult = Math.min(100, vic.ult + damage * 0.6);
  // what this power does to the Monstar it hit
  const sk = style === 'levitate' ? 'lift' : TYPE_STATUS[att.type];
  if (sk && !frac && vic.guardT <= 0 && (kind === 'special' || style === 'levitate' || Math.random() < 0.15)) applyStatus(m, vic, sk, att, events, (kind === 'special' && att.ultOn ? 1.5 : 1) * (att.sg >= 3 ? 1.3 : 1));
  const push = vic.status && STATUS[vic.status.k].push || 1;
  const kb = knock * vic.mods.knockback * push; vic.vx += dirx * kb; vic.vy += diry * kb;
  const exp = Math.max(1, Math.round(damage * EXP_RULES.perDamage * (crit ? EXP_RULES.critBonus : 1)));
  const pw = (power ?? STYLES[style].power) * (kind === 'special' && att.ultOn ? 1.7 : 1);
  events.push({ type: 'hit', attacker: att.side, victim: vic.side, damage, kind, style, eff, crit, exp, victimMaxHp: vic.teamMax || vic.maxHp, vx: Math.round(vic.x), vy: Math.round(vic.y),
    lvl: att.level, atk: kind === 'special' ? att.stats.spAttack : att.stats.attack, pw }); // lvl/atk/pw size the SOL moved (hitFee)
  gainExp(m, att, exp, events);
  return true;
}

// Elemental benders hold the shot button to charge: let go and a bigger blast leaves with up to double the damage. A quick tap fires the normal shot.
const CHARGERS = new Set(['Aquari', 'Rokko', 'Blazen', 'Gusti', 'Eclipse Sovereign', 'Tide Weaver', 'Ember Weaver', 'Volt Weaver', 'Stone Weaver', 'Halo Slinger', 'Sariel the Watcher', 'Nerath the Nephilim', 'Enkar the Anunnaki', 'Rikkolo', 'Terrok', 'Zephar', 'Tydal', 'Ignar', 'Voltz', 'Terra', 'Pyra', 'Zephyria', 'Nexus', 'Vulkar', 'Karnolith', 'Aeralon', 'Obsidian Nexus', 'Enki', 'ANU']), CHARGE_MAX = 1.5, CHARGE_TAP = 0.25; // seconds of real time
function cast(m, f, kind, lvl = 0) {
  const style = f.styles[kind], S = STYLES[style];
  f.energy -= S.cost; f.cd[kind] = S.cd * (kind === 'special' ? f.mods.specialCd : 1) * (f.kit?.[kind]?.cd ?? 1); f.actions++;
  f.castT = 0; f.castKind = kind;
  const id = m.nextId++;
  if (kind === 'basic' && lvl >= 0.25 && f.mon?.species?.name === 'Enki') { // Enki: the storm disc over his head (up to 8x as big) detonates right in front of the rival
    const foe = foeOf(m, f), [nx, ny] = norm(f.x - foe.x, f.y - foe.y), ST = STYLES.strike;
    m.effects.push({ id, owner: f.side, by: f, kind: 'basic', style: 'strike', type: f.type, sid: f.speciesId, x: foe.x, y: foe.y, dx: -nx, dy: -ny, gx: foe.x + nx * 24, gy: foe.y + ny * 24,
      t: ST.hitAt * 0.55, dur: ST.dur, hit: false, nextTick: 0, thrown: 0, bolted: false, rad: 60 + lvl * 100, pw: S.power * 1.6 * (1 + lvl * 2), eb: 1 });
    return; }
  if (style === 'projectile') {
    const sp = S.speed * f.mods.projectileSpeed * (kind === 'basic' ? f.kit?.basic.speed ?? 1 : 1);
    const shots = (kind === 'basic' ? f.kit?.basic.shots ?? 1 : f.kit?.special.shots ? f.kit.special.shots + (Math.random() < 0.5 ? 1 : 0) : 1) * (kind === 'basic' && lvl >= 0.3 && TWIN_CHARGE.has(f.mon?.species?.name) ? 2 : 1); // Gust Volley: 3 or 4 balls; the four starter Masters' charged blast fires twice as many
    for (let k = 0; k < shots; k++) {
      const look = f.kit?.[kind]?.look, spread = look === 'boulder' ? 0.3 : 0.22, vary = look === 'boulder' ? 0.75 + Math.random() * 0.5 : 1; // slabs come out differently
      const a = Math.atan2(f.fy, f.fx) + (shots > 1 ? (k - (shots - 1) / 2) * spread + (look === 'boulder' ? (Math.random() - 0.5) * 0.12 : 0) : 0), dx = Math.cos(a) * vary, dy = Math.sin(a) * vary;
      m.projectiles.push({ id: k ? m.nextId++ : id, owner: f.side, by: f, kind, style, type: f.type, sid: f.speciesId, x: f.x + dx * 36, y: f.y + dy * 36,
        vx: dx * sp, vy: dy * sp, r: S.r * (f.kit?.[kind]?.big || 1) * (1 + lvl * 0.7), chg: lvl > 0 ? Math.round(lvl * 100) / 100 : 0, life: S.life * (f.kit?.[kind]?.seek ? 3 : 1), hitDone: false, missDone: false, homing: !!f.kit?.[kind]?.homing, leech: f.kit?.[kind]?.leech, pw: shots > 1 ? S.power * (kind === 'special' ? 0.55 : 0.62) * (kind === 'special' ? f.kit?.special.power ?? 1 : 1) * 1.6 : undefined, kb: kind === 'basic' ? f.kit?.basic.knock || 1 : look === 'boulder' ? 2 : f.kit?.special.knock || 1, look, onHit: f.kit?.[kind]?.status, zap: !!f.kit?.[kind]?.zap, turn: f.kit?.[kind]?.seek ? 9 : f.kit?.[kind]?.homing ? 3.4 : undefined });
    }
    if (lvl > 0) for (const q of m.projectiles.slice(-shots)) q.pw = (q.pw ?? S.power) * (1 + lvl * 0.8); // a charged shot hits up to twice as hard
    return;
  }
  const e = { id, owner: f.side, by: f, kind, style, type: f.type, sid: f.speciesId, x: f.x, y: f.y, dx: f.fx, dy: f.fy,
    gx: 0, gy: 0, t: 0, dur: S.dur, hit: false, nextTick: 0, thrown: 0, bolted: false };
  if (style === 'strike') {
    const vic = foeOf(m, f);
    const along = clamp((vic.x - f.x) * f.fx + (vic.y - f.y) * f.fy, 90, S.range * (f.kit?.special.reach ?? 1) + 40);
    e.gx = clamp(f.x + f.fx * along, 30, ARENA.w - 30); e.gy = clamp(f.y + f.fy * along, 60, ARENA.h - 30);
  }
  if (style === 'levitate') f.levT = S.dur;
  if (S.root) f.rootT = S.dur;
  m.effects.push(e);
}

function runEffect(m, e, dt, events) {
  const att = e.by || m.fighters[e.owner], S = STYLES[e.style], vics = rivalsOf(m, e.owner), vic = m.squad ? foeOf(m, att) : vics[0];
  if (!vic) { e.t = e.dur; return; }
  const prevT = e.t; e.t += dt;
  if (e.stick) { e.gx = e.x = e.stick.x; e.gy = e.y = e.stick.y; }
  if (e.follow) { e.gx = e.x = e.follow.x; e.gy = e.y = e.follow.y; if (!e.follow.status || e.follow.status.k !== 'whirl') e.t = Math.max(e.t, e.dur - 0.15); }
  if (e.track && e.t < S.hitAt && !e.hit) { const k2 = Math.min(1, dt * (e.trackRate || 3.2)); e.gx += (vic.x + (e.ox || 0) - e.gx) * k2; e.gy += (vic.y + (e.oy || 0) - e.gy) * k2; } // lightning chases the rival until it strikes
  if (S.root) { e.x = att.x; e.y = att.y; }
  const R = ARENA.radius * 0.9;
  if (e.style === 'cone') {
    while (e.nextTick <= e.t && e.nextTick < S.dur) {
      for (const v of vics) { const dx = v.x - e.x, dy = v.y - e.y, d = Math.hypot(dx, dy);
        const ang = Math.acos(clamp((dx * e.dx + dy * e.dy) / (d || 1), -1, 1));
        if (d < S.range + R && ang < S.angle + 0.15) land(m, att, v, e.kind, e.style, events, e.dx, e.dy, 40); }
      e.nextTick += S.tick;
    }
  } else if (e.style === 'levitate') {
    // debris orbits the user, then is hurled at the rival one piece at a time
    while (e.thrown < S.throws.length && e.t >= S.throws[e.thrown]) {
      const k = e.thrown++, a = k * 2.1 + 0.6, ox = att.x + Math.cos(a) * 46, oy = att.y - 30 + Math.sin(a) * 24;
      const [nx, ny] = norm(vic.x - ox, vic.y - oy), D = STYLES.debris;
      m.projectiles.push({ id: m.nextId++, owner: att.side, by: att, kind: 'special', style: 'debris', type: att.type, sid: att.speciesId, x: ox, y: oy,
        vx: nx * D.speed, vy: ny * D.speed, r: D.r, life: D.life, hitDone: false, missDone: false });
    }
    if (!e.bolted && e.t >= S.boltAt) {
      e.bolted = true; e.gx = vic.x; e.gy = vic.y;
      if (Math.hypot(vic.x - att.x, vic.y - att.y) < S.range) { const [nx, ny] = norm(vic.x - att.x, vic.y - att.y); land(m, att, vic, 'special', 'levitate', events, nx, ny, 120, S.boltPower); }
      else events.push({ type: 'miss', attacker: att.side, victim: vic.side, style: 'levitate' });
    }
  } else if (e.selfHeal && !e.hit && prevT < S.hitAt && e.t >= S.hitAt) {
    e.hit = true; if (att.hp > 0) { const h = Math.round(att.maxHp * e.selfHeal); att.hp = Math.min(att.maxHp, att.hp + h); events.push({ type: 'status', side: att.side, k: 'mark', label: '+' + h + ' HP' }); }
  } else if (!e.hit && prevT < S.hitAt && e.t >= S.hitAt) {
    e.hit = true;
    let any = false;
    for (const v of vics) {
      if (e.style === 'strike') {
        if (Math.hypot(v.x - e.gx, v.y - e.gy) < (e.rad || S.radius) + R * 0.6) { any = true; const [nx, ny] = norm(v.x - e.gx, v.y - e.gy);
          att._crit = !!e.crit; const hp0 = v.hp, ok = land(m, att, v, e.kind, e.style, events, nx, ny, e.hs || e.bs ? 60 : e.ob ? 380 : 200, e.pw, e.frac || 0); att._crit = false;
          if (ok && e.then) e.then(v, events);
          if (ok && e.heal && hp0 > v.hp) { const h = Math.round((hp0 - v.hp) * e.heal); att.hp = Math.min(att.maxHp, att.hp + h); events.push({ type: 'status', side: att.side, k: 'mark', label: '+' + h + ' HP' }); }
          if (ok && e.grp != null) (m.stormHit[e.grp] ||= new Set()).add(v); }
      } else {
        const x2 = e.x + e.dx * S.range * (e.reach || 1), y2 = e.y + e.dy * S.range * (e.reach || 1);
        if (segDist(v.x, v.y, e.x, e.y, x2, y2) < (e.wid || S.width) / 2 + R) { any = true; const hp0 = v.hp; if (land(m, att, v, e.kind, e.style, events, e.dx, e.dy, e.style === 'beam' ? 280 : 90, e.pw) && e.drain) att.hp = Math.min(att.maxHp, att.hp + (hp0 - v.hp) * 0.5); }
      }
    }
    if (e.endDaze != null) for (const v of m.stormHit?.[e.endDaze] || []) if (v.hp > 0) applyStatus(m, v, 'daze', att, events); // Boulder Storm: dazed afterwards
    if (!any && (e.style === 'strike' || e.style !== 'whip' || Math.hypot(vic.x - e.x, vic.y - e.y) < S.range + 60)) events.push({ type: 'miss', attacker: att.side, victim: vic.side, style: e.style });
  }
}

// ---------- autopilot movement ----------
function autoMove(m, f, foe) {
  const M = MOTION[f.motion], A = f.auto;
  const T = TICK * GAME_SPEED * (m.pace || 1); A.t -= T; A.phase += T;
  const dx = foe.x - f.x, dy = foe.y - f.y, d = Math.hypot(dx, dy), [nx, ny] = norm(dx, dy);
  if (A.t <= 0) {
    A.t = M.flip * (0.6 + Math.random() * 0.8);
    if (Math.random() < 0.55) A.strafe *= -1;
    A.pause = Math.random() < M.pause ? 0.25 + Math.random() * 0.35 : 0;
    if (M.slide) { const a = Math.random() * Math.PI * 2; A.slide = [Math.cos(a), Math.sin(a)]; }
  }
  if (A.pause > 0) { A.pause -= T; return { mx: 0, my: 0, dash: false }; }
  const want = (PREFERRED_RANGE[f.styles.basic] || 280) * M.keep * (M.rush && (A.phase % 3) < 1.1 ? 0.35 : 1);
  const radial = d > want + 40 ? 1 : d < want - 40 ? -1 : 0;
  let wave = M.wave ? Math.sin(A.phase * 2.2) * 0.7 : 0;
  let mx = nx * radial + (-ny) * A.strafe * (0.85 + wave), my = ny * radial + nx * A.strafe * (0.85 + wave);
  if (M.slide) { mx = mx * 0.4 + A.slide[0] * 0.8; my = my * 0.4 + A.slide[1] * 0.8; }
  // steer back toward the middle near walls
  const cx = (BOUNDS.x0 + BOUNDS.x1) / 2, cy = (BOUNDS.y0 + BOUNDS.y1) / 2;
  if (f.x < BOUNDS.x0 + 60 || f.x > BOUNDS.x1 - 60) { mx += Math.sign(cx - f.x) * 0.9; if (M.slide) A.slide[0] = Math.sign(cx - f.x); }
  if (f.y < BOUNDS.y0 + 50 || f.y > BOUNDS.y1 - 40) { my += Math.sign(cy - f.y) * 0.9; if (M.slide) A.slide[1] = Math.sign(cy - f.y); }
  let dash = Math.random() < M.dash;
  const pk = m.pickups?.[0]; // hurt Monstars go for the heal
  if (pk && f.hp / f.maxHp < 0.65 && Math.hypot(pk.x - f.x, pk.y - f.y) < 420) { [mx, my] = norm(pk.x - f.x, pk.y - f.y); }
  // dodge incoming attacks
  for (const p of m.projectiles) {
    if (p.owner === f.side) continue;
    const px = f.x - p.x, py = f.y - p.y, pd = Math.hypot(px, py);
    if (pd < 150 && (p.vx * px + p.vy * py) > 0 && Math.random() < 0.08 * M.speed) { mx = -p.vy; my = p.vx; if (Math.random() < 0.5) { mx = -mx; my = -my; } dash = dash || Math.random() < 0.4; }
  }
  for (const e of m.effects) if (e.owner !== f.side && e.style === 'strike' && Math.hypot(e.gx - f.x, e.gy - f.y) < 120) { mx = f.x - e.gx; my = f.y - e.gy; }
  if (M.blink && f.blinkT === 0 && Math.random() < M.blink) { // teleport a short hop sideways
    const a = Math.atan2(ny, nx) + (Math.random() < 0.5 ? 1.6 : -1.6);
    f.x += Math.cos(a) * 140; f.y += Math.sin(a) * 90; f.blinkT = 0.35; f.iframes = Math.max(f.iframes, 0.2); collide(f);
  }
  const [ux, uy] = norm(mx, my);
  return { mx: ux * M.speed, my: uy * M.speed, dash };
}

/** Advance one tick. Returns events: hit, miss and level ({type:'level', evolved}). */
/** Seconds at the start of a fight while the Monstars teleport in as orbs (the battle waits for them). */
export const INTRO_SECONDS = 1.3;
// ---------- Aura Ascension (Aura Warriors) ----------
// An Aura Warrior can power up mid-fight into an Aura form, then turns back to normal when it runs out.
// Each form unlocks with level: I gold (Lv3), II purple (Lv10), III green (Lv25), IV red (Lv50), V white (Lv80).
// Higher forms: longer hair, bigger aura, more damage and speed, and they last longer.
export const AURA_FORMS = Object.freeze([null,
  { name: 'Aura I', col: '#ffd23f', lv: 3, dmg: 1.2, spd: 1.12, dur: 10 }, { name: 'Aura II', col: '#b45aff', lv: 10, dmg: 1.32, spd: 1.16, dur: 11 },
  { name: 'Aura III', col: '#3aff7a', lv: 25, dmg: 1.45, spd: 1.2, dur: 12 }, { name: 'Aura IV', col: '#ff3b3b', lv: 50, dmg: 1.6, spd: 1.25, dur: 13 },
  { name: 'Aura V', col: '#f4fbff', lv: 80, dmg: 1.8, spd: 1.32, dur: 14 }, 'Jachin', 'Boaz', 'God Particle']);
export const auraTier = level => AURA_FORMS.reduce((t, f, i) => (f && level >= f.lv ? i : t), 0);
function ascend(m, f, events) {
  const tier = auraTier(f.level);
  if (!tier) { f.cd.asc = 1; events.push({ type: 'status', side: f.side, k: 'mark', label: 'REACH LV3 TO ASCEND' }); return; }
  const A = AURA_FORMS[tier]; f.asc = tier; f.ascT = A.dur; f.cd.asc = A.dur + 18; f.energy = 100; f.iframes = Math.max(f.iframes, 0.6);
  events.push({ type: 'ascend', side: f.side, tier, name: A.name });
}
export function step(m, realDt = TICK) {
  if (m.over) return [];
  if (m.intro > 0) { m.intro = Math.max(0, m.intro - realDt); return []; }
  const events = [];
  m.t += realDt;
  const dt = realDt * GAME_SPEED * (m.pace || 1); // everything below runs at game speed (squad: 0.8x of that)
  // HP never comes back on its own: only healing powers (Mending Step, Renewal guard, Soul Drain) restore it
  for (const side of [0, 1]) { // 3v3 manual switch
    m.swCd[side] = Math.max(0, m.swCd[side] - dt);
    const want = m.fighters[side].input.sw;
    if (want >= 0 && want < m.teams[side].length && want !== m.slot[side] && m.swCd[side] === 0 && alive(m, side, want)) switchIn(m, side, want, events, 'switch');
  }
  if (m.squad) for (const f of onField(m)) if (m.fighters[f.side] !== f && !f.human) f.input = sanitizeInput(aiFor(m, f, f.mem)); // (Boss Arena online: other players drive their own) // teammates fight on their own
  for (const f of onField(m)) {
    const foe = foeOf(m, f);
    const inp = f.input, mods = f.mods;
    for (const k in f.cd) f.cd[k] = Math.max(0, f.cd[k] - dt);
    if (f.ascT > 0) { f.ascT = Math.max(0, f.ascT - dt); if (f.ascT === 0) { events.push({ type: 'descend', side: f.side }); f.asc = 0; } } // back to normal
    for (const k of ['iframes', 'guardT', 'dashT', 'rootT', 'hurtT', 'blinkT', 'levT', 'recT', 'trT']) f[k] = Math.max(0, (f[k] || 0) - dt);
    const st = f.status, SS = st ? STATUS[st.k] : null;
    if (st) {
      st.t -= dt;
      if (SS.dot) { st.acc += f.maxHp * SS.dot * dt; if (st.acc >= 2) { const dmg = Math.min(Math.floor(st.acc), Math.ceil(f.hp)); st.acc -= Math.floor(st.acc); // burn/poison can finish a Monstar off
        if (dmg > 0) { f.hp -= dmg; const src = m.fighters[st.src]; events.push({ type: 'hit', attacker: st.src, victim: f.side, damage: dmg, kind: 'status', style: st.k, eff: 1, crit: false, exp: 0, victimMaxHp: f.teamMax || f.maxHp, lvl: src?.level || 1, atk: src?.stats.spAttack || 80, pw: 6 }); if (src) src.ult = Math.min(100, src.ult + dmg * 0.5); } } }
      if (st.k === 'trance' && st.px != null) { const k2 = Math.min(1, dt * 4); f.x += (st.px - f.x) * k2; f.y += (st.py - f.y) * k2; f.vx = f.vy = 0; collide(f); } // drawn to Boaz's star
      if (SS.lift) { // carried around in the air by psychic force, can't do anything
        st.ph += dt * (st.noHold ? 9 : 4.2); const holder = st.noHold ? null : m.fighters[st.src];
        const cx = holder ? (st.ax + (holder.x + holder.fx * 160 - st.ax) * Math.min(1, (st.max - st.t) * 0.8)) : st.ax;
        f.x = cx + Math.cos(st.ph) * 70; f.y = st.ay + Math.sin(st.ph * 1.3) * 40; f.vx = f.vy = 0; collide(f);
        if (st.t <= 0) { f.recT = 0.5; f.vy = 160; // slammed down at the end
          if (st.slam && st.by) { f.status = null; land(m, st.by, f, 'special', 'strike', events, 0, 1, 40, st.slam); applyStatus(m, f, 'daze', st.by, events); } }
      }
      if (st.t <= 0 && f.status === st) f.status = null;
    }
    const stopped = !!(f.status && SS.stop) || f.recT > 0, noAct = !!(f.status && SS.act) || f.recT > 0;
    f.castT += dt;
    f.energy = Math.min(100, f.energy + 14 * mods.energyRegen * dt);
    // movement: player steering wins, otherwise the Monstar moves on its own
    let mx = inp.mx, my = inp.my, wantDash = inp.dash;
    if (m.auto && !mx && !my) { const a = autoMove(m, f, foe); mx = a.mx; my = a.my; wantDash = wantDash || a.dash; }
    if (f.status && SS.confuse) { mx = -mx; my = -my * 0.6 + Math.sin(m.t * 7) * 0.5; } // stumbles the wrong way
    if (stopped) { mx = 0; my = 0; wantDash = false; }
    // aim: player's aim if given, otherwise straight at the rival with a little lead
    if (f.rootT === 0) {
      if (inp.ax || inp.ay) { f.fx = inp.ax; f.fy = inp.ay; }
      else { const lead = 0.18; [f.fx, f.fy] = norm(foe.x + foe.vx * lead - f.x, foe.y + foe.vy * lead - f.y); }
    }
    f.burstT = Math.max(0, f.burstT - dt);
    const speed = (f.burstT > 0 ? 1.7 : 1) * (140 + f.stats.speed * 1.4) * PACE * (f.rootT > 0 ? 0.2 : 1) * (f.status && SS.slow || 1) * (f.hzSlow || 1) * (f.ascT > 0 ? AURA_FORMS[f.asc].spd : 1) * (1 + BATTLE_FORM_SPD * (f.bf || 0));
    if (wantDash && f.cd.dash === 0 && f.rootT === 0) doDash(m, f, foe, mx, my, events);
    const ox = f.x, oy = f.y;
    if (f.dashT > 0) { const ds = (f.kit?.dash.dist ?? 1) * (f.sg >= 2 ? 1.25 : 1) * (f.dashKind === 'leap' ? 2.2 : 3.0); f.x += f.dvx * speed * ds * dt * MV; f.y += f.dvy * speed * ds * dt * MV; dashTick(m, f, foe, events); }
    else if (f.dashKind) dashEnd(m, f, foe, events);
    else { f.x += mx * speed * dt * MV; f.y += my * speed * dt * MV; }
    f.x += f.vx * dt; f.y += f.vy * dt; const damp = Math.pow(0.02, dt); f.vx *= damp; f.vy *= damp;
    collide(f);
    f.moving = Math.hypot(f.x - ox, f.y - oy) > 0.5;
    if (inp.guard && !noAct && f.cd.guard === 0 && f.energy >= 20) doGuard(m, f, foe, events);
    if (f.guardT > 0) { if (f.guardKind === 'mend') f.hp = Math.min(f.maxHp, f.hp + f.maxHp * 0.06 * dt); if (f.guardKind === 'fortress') { f.x = ox; f.y = oy; } }
    else f.guardKind = null;
    f.cd.counter = Math.max(0, (f.cd.counter || 0) - dt);
    if (inp.mega && !noAct && f.rootT === 0 && f.ult >= 100) { f.ult = 0; megaShot(m, f, foe, events); }
    f.orb = Math.min(100, (f.orb || 0) + dt * 6.5);
    if (inp.orb && !noAct && f.orb >= 100) { f.orb = 0; orbBlast(m, f, foe, events); }
    if (inp.asc && f.aura && !noAct && !(f.ascT > 0) && !(f.cd.asc > 0)) ascend(m, f, events);
    let released = 0; // elemental benders: hold the shot button to charge, let go to fire
    if (f.charger) {
      if (inp.atk && !noAct && f.rootT === 0 && f.cd.basic === 0 && f.energy >= STYLES[f.styles.basic].cost) { f.chg = Math.min(CHARGE_MAX, f.chg + realDt); // charge runs in real time, not game speed
        if (f.chg >= CHARGE_MAX) { released = f.chg; f.chg = 0; } } // fully charged: it fires by itself
      else if (!inp.atk && f.chg > 0) { released = f.chg; f.chg = 0; }
      else if (!inp.atk || noAct || f.rootT > 0) f.chg = 0;
    }
    if (f.rootT === 0 && !noAct) for (const kind of ['special', 'basic']) {
      const want = kind === 'basic' ? (f.charger ? released > 0 : inp.atk) : inp.sp;
      if (want && f.cd[kind] === 0 && f.energy >= STYLES[f.styles[kind]].cost) {
        if (f.status && SS.fail && Math.random() < SS.fail) { f.cd[kind] = 0.5; events.push({ type: 'status', side: f.side, k: f.status.k, label: "CAN'T MOVE!" }); break; }
        f.ultOn = kind === 'special' && f.ult >= 100; if (f.ultOn) { f.ult = 0; events.push({ type: 'ult', side: f.side }); }
        cast(m, f, kind, kind === 'basic' && released > CHARGE_TAP ? Math.min(1, released / CHARGE_MAX) : 0); break;
      }
    }
  }
  if (m.summons?.length) { // summoned titans: walk to the rival and keep attacking until their time runs out
    for (const q of m.summons) { const foe = foeOf(m, q.by); q.life -= dt; q.ct += dt; if (!foe || foe.hp <= 0) continue;
      const dx = foe.x - q.x, dy = foe.y - q.y, d = Math.hypot(dx, dy) || 1; q.fx = dx / d; q.fy = dy / d;
      q.mv = d > 230; if (q.mv) { q.x = clamp(q.x + q.fx * 150 * dt, 50, ARENA.w - 50); q.y = clamp(q.y + q.fy * 150 * dt, BOUNDS.y0, BOUNDS.y1); }
      q.cd -= dt; if (q.cd <= 0 && d < 520) { q.cd = 1.25; q.ct = 0; const sp = STYLES.projectile.speed;
        m.projectiles.push({ id: m.nextId++, owner: q.side, by: q.by, kind: 'special', style: 'projectile', type: q.by.type, sid: q.sid, x: q.x + q.fx * 40, y: q.y + q.fy * 40, vx: q.fx * sp, vy: q.fy * sp, r: 18, life: 1.5, hitDone: false, missDone: false, pw: q.pw, homing: true, turn: 2.6 }); } }
    m.summons = m.summons.filter(q => q.life > 0 && q.by.hp > 0); }
  for (const p of m.projectiles) {
    if (p.wait > 0) { p.wait -= dt; const o = p.by || m.fighters[p.owner]; p.x = o.x + p.ox; p.y = o.y + p.oy; continue; } // charging up beside its owner
    if (p.homing) { const tg = foeOf(m, p.by || m.fighters[p.owner]), sp = Math.hypot(p.vx, p.vy), [hx, hy] = norm(tg.x - p.x, tg.y - p.y), [cx, cy] = norm(p.vx, p.vy), tt = Math.min(1, (p.turn || 2.2) * dt);
      const [nx, ny] = norm(cx + (hx - cx) * tt, cy + (hy - cy) * tt); p.vx = nx * sp; p.vy = ny * sp; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
    if (p.x < 0 || p.x > ARENA.w || p.y < 0 || p.y > ARENA.h) p.life = 0;
    const wall = m.layout ? wallAt(m.layout.wl, p.x, p.y, p.r * 0.4) : ARENA.rocks.find(r => Math.hypot(p.x - r.x, p.y - r.y) < r.r + p.r * 0.5);
    if (wall && p.life > 0) { p.life = 0; if (m.layout) events.push({ type: 'wallhit', x: Math.round(p.x), y: Math.round(p.y), k: wall.k }); } // barriers block shots
    const att = p.by || m.fighters[p.owner], vic = rivalsOf(m, p.owner).find(v => Math.hypot(p.x - v.x, p.y - v.y) < p.r + ARENA.radius * 0.9) || m.fighters[1 - p.owner];
    const near = Math.hypot(p.x - vic.x, p.y - vic.y) < p.r + ARENA.radius * 0.9;
    if (p.life > 0 && !p.hitDone && near) {
      if (vic.iframes > 0) { if (!p.missDone) { p.missDone = true; events.push({ type: 'miss', attacker: att.side, victim: vic.side, style: p.style }); } }
      else if (vic.guardT > 0 && vic.guardKind === 'reflect' && !p.reflected) { // Mirror Shell sends it back
        p.owner = vic.side; p.by = vic; p.vx = -p.vx * 1.15; p.vy = -p.vy * 1.15; p.reflected = true; p.life = Math.max(p.life, 0.8); events.push({ type: 'blocked', attacker: att.side, victim: vic.side, style: p.style, guard: 'reflect' }); }
      else { const [nx, ny] = norm(p.vx, p.vy), hp0 = vic.hp; if (land(m, att, vic, p.kind, p.style, events, nx, ny, (p.style === 'debris' ? 160 : p.lt ? 25 : 90) * (p.kb || 1), p.pw)) { p.hitDone = true; p.life = 0;
        if (p.leech && hp0 > vic.hp && att.hp > 0) { const h = Math.round((hp0 - vic.hp) * p.leech); if (h > 0) { att.hp = Math.min(att.maxHp, att.hp + h); events.push({ type: 'status', side: att.side, k: 'mark', label: '+' + h + ' HP' }); } } // Drain Sting / Goo Wrap absorb energy
        if (p.onHit && vic.hp > 0) applyStatus(m, vic, p.onHit, att, events, 0.6); // Ice Balls freeze
        if (p.zap && vic.hp > 0) { const z = Math.max(1, Math.round(vic.maxHp * 0.02)); vic.hp = Math.max(0, vic.hp - z); events.push({ type: 'status', side: vic.side, k: 'paralyze', label: 'ZAP! -' + z }); } // COVO's ice balls: lightning jumps out
        if (p.lt) { m.zapped ||= {}; // Storm Orbs: the first ball to hit stuns; the rest zap
          if (!m.zapped[p.grp]) { m.zapped[p.grp] = 1; applyStatus(m, vic, 'stun', att, events, 0.3); } else events.push({ type: 'status', side: vic.side, k: 'paralyze', label: 'ZAP!' }); } } }
    }
  }
  m.projectiles = m.projectiles.filter(p => p.life > 0);
  for (const e of m.effects) runEffect(m, e, dt, events);
  m.effects = m.effects.filter(e => e.t < e.dur);
  hazards(m, dt, events);
  for (const f of (m.squad ? m.roster.flat() : m.fighters)) if (f.hp <= 0 && f.kit?.rise && !f.rose && !f.down) { // Jachin's Second Rising: once per battle, a pillar of light raises him again
    f.rose = true; f.hp = Math.max(1, Math.round(f.maxHp * (f.kit.rise.heal || 0.5))); f.iframes = 1.6; f.status = null; f.recT = 0;
    events.push({ type: 'rise', side: f.side, x: Math.round(f.x), y: Math.round(f.y), label: f.kit.rise.name }); events.push({ type: 'status', side: f.side, k: 'mark', label: 'SECOND RISING!' }); }
  const out = [false, false];
  for (const side of [0, 1]) if (m.fighters[side].hp <= 0) { // fainted: send in the next team member (squad: take control of one still standing)
    const next = m.teams[side].findIndex((_, i) => i !== m.slot[side] && alive(m, side, i));
    if (next >= 0) switchIn(m, side, next, events, 'faint'); else out[side] = true;
  }
  if (m.squad) for (const f of m.roster.flat()) if (f.hp <= 0 && !f.down) { f.down = true; events.push({ type: 'faint', side: f.side, slot: f.slot, speciesId: f.speciesId }); }
  if (out[0] || out[1]) {
    m.over = true; m.reason = 'ko';
    m.winner = out[0] && out[1] ? null : out[0] ? 1 : 0;
  } else if (m.t >= m.limit) {
    m.over = true; m.reason = 'time';
    const pa = teamHpFrac(m, 0), pb = teamHpFrac(m, 1);
    m.winner = Math.abs(pa - pb) < 1e-9 ? null : pa > pb ? 0 : 1;
  }
  if (m.over) finishExp(m, events);
  return events;
}

function finishExp(m, events) {
  if (m.finished) return; m.finished = true;
  for (const f of m.roster.flat().filter(Boolean)) { // every team member that took part
    let bonus = m.reason === 'forfeit' && m.winner !== f.side ? 0 : EXP_RULES.finishBonus;
    if (m.winner === f.side) bonus += EXP_RULES.koBonus;
    const active = m.fighters[f.side] === f;
    if (bonus) { if (active) events.push({ type: 'bonus', side: f.side, exp: bonus }); gainExp(m, f, bonus, active ? events : []); }
  }
}

/** Forfeit (disconnect or quit): the other side wins. Leaving never avoids paying the pot. */
export function forfeit(m, side) { if (!m.over) { m.over = true; m.reason = 'forfeit'; m.winner = 1 - side; return finishExp(m, []); } }

/** Compact snapshot for clients. */
export function snapshot(m) {
  const r = v => Math.round(v * 10) / 10;
  const tm = m.teams[0].length > 1 || m.teams[1].length > 1
    ? m.teams.map((t, side) => t.map((mo, i) => { const f = m.roster[side][i]; return { s: mo.species.id, hp: f ? Math.max(0, Math.round(f.hp)) : mo.stats.hp * BATTLE_HP, mx: f ? f.maxHp : mo.stats.hp * BATTLE_HP, lv: f ? f.level : mo.level }; })) : null;
  return { t: r(m.t), in: r(m.intro || 0), lay: m.layout ? { hz: m.layout.hz, wl: m.layout.wl, ck: m.cracks.map(c => ({ x: Math.round(c.x), y: Math.round(c.y), rx: c.rx, ry: c.ry, l: r(c.life), ...(c.k === 'crack' ? {} : { k: c.k, wr: c.k === 'bolt' ? r(Math.max(0, c.life - 0.7)) : 0 }) })) } : null, over: m.over, winner: m.winner, reason: m.reason, ar: m.arena, tm, sl: m.slot.slice(), sc: m.swCd.map(r),
    f: m.fighters.map(f => { const p = expProgress(f); return { s: f.speciesId, x: r(f.x), y: r(f.y), fx: r(f.fx), fy: r(f.fy), hp: r(f.hp), max: f.maxHp, en: Math.round(f.energy),
      cd: { b: r(f.cd.basic), s: r(f.cd.special), d: r(f.cd.dash), g: r(f.cd.guard), a: r(f.cd.asc || 0) }, as: f.ascT > 0 ? f.asc : 0, au: f.aura ? 1 : 0, i: f.iframes > 0, g: f.guardT > 0,
      mv: f.moving, ds: f.dashT > 0, ct: r(Math.min(f.castT, 9)), ck: f.castKind, hu: r(f.hurtT),
      lv: f.level, sg: f.bfOn ? f.bf : stageFor(f.level).id, tr: f.trT > 0 ? r(f.trT) : 0, xi: p.into, xn: p.need, xg: f.expGained, fl: MOTION[f.motion].float || f.levT > 0, lt: r(f.levT), bk: r(f.blinkT), mo: f.motion,
      bs: f.styles.basic, ss: f.styles.special, sh: f.shield ?? 0, gk: f.guardT > 0 ? f.guardKind : null, bt: f.burstT > 0,
      st: f.status?.k || null, stt: f.status ? r(f.status.t / f.status.max) : 0, rc: f.recT > 0, ul: Math.round(f.ult), ob: Math.round(f.orb || 0), ty: f.type, uo: f.ultOn && f.castT < 1.2, cg: f.chg > CHARGE_TAP * 0.5 ? r(f.chg / CHARGE_MAX) : 0 }; }),
    x: m.squad ? m.roster.flat().filter(f => f.hp > 0 && m.fighters[f.side] !== f).map(f => ({ sd: f.side, sl: f.slot, s: f.speciesId, as: f.ascT > 0 ? f.asc : 0, x: r(f.x), y: r(f.y), fx: r(f.fx), fy: r(f.fy), hp: r(f.hp), max: f.maxHp,
      mv: f.moving, ds: f.dashT > 0, ct: r(Math.min(f.castT, 9)), ck: f.castKind, hu: r(f.hurtT), lv: f.level, sg: f.bfOn ? f.bf : stageFor(f.level).id, tr: f.trT > 0 ? r(f.trT) : 0, fl: MOTION[f.motion].float || f.levT > 0, lt: r(f.levT), bk: r(f.blinkT), mo: f.motion,
      bs: f.styles.basic, ss: f.styles.special, i: f.iframes > 0, g: f.guardT > 0, gk: f.guardT > 0 ? f.guardKind : null, st: f.status?.k || null, stt: f.status ? r(f.status.t / f.status.max) : 0, rc: f.recT > 0, ul: Math.round(f.ult), en: Math.round(f.energy), ob: Math.round(f.orb || 0), ty: f.type })) : null,
    sq: m.squad ? 1 : 0, lim: m.limit, pk: m.pickups.map(q => ({ id: q.id, x: r(q.x), y: r(q.y), k: q.k, l: r(q.life) })), gs: GAME_SPEED * (m.pace || 1),
    p: m.projectiles.map(p => ({ id: p.id, o: p.owner, k: p.kind, st: p.style, ty: p.type, sid: p.sid, x: r(p.x), y: r(p.y), vx: Math.round(p.vx), vy: Math.round(p.vy), r: p.r, lt: p.lt ? 1 : 0, w: p.wait > 0 ? 1 : 0, lk: p.look || null, cg: p.chg || 0 })),
    e: m.effects.map(e => ({ id: e.id, o: e.owner, k: e.kind, st: e.style, ty: e.type, sid: e.sid, x: r(e.x), y: r(e.y), dx: r(e.dx * 100) / 100, dy: r(e.dy * 100) / 100,
      gx: r(e.gx), gy: r(e.gy), t: Math.round(e.t * 100) / 100, d: e.dur, ra: e.rad || 0, wd: e.wid || 0, mg: e.mega ? 1 : 0, ls: e.ls ? 1 : 0, tw: e.tw ? 1 : 0, hs: e.hs ? 1 : 0, bs: e.bs ? 1 : 0, fg: e.fg ? 1 : 0, iw: e.iw ? 1 : 0, hb: e.hb ? 1 : 0, eb: e.eb ? 1 : 0, gv: e.gs ? 1 : 0, ob: e.ob ? 1 : 0, bb: e.bb ? 1 : 0 })),
    sm: (m.summons || []).map(q => ({ sd: q.side, s: q.sid, x: r(q.x), y: r(q.y), fx: r(q.fx * 100) / 100, fy: r(q.fy * 100) / 100, mv: q.mv ? 1 : 0, ct: Math.round(q.ct * 100) / 100, l: Math.round(q.life * 10) / 10 })) };
}

/** Opponent brain for AI matches: movement is the autopilot; this decides when to attack. */
export function aiInput(m, side, mem = {}) { return aiFor(m, m.fighters[side], mem); }
function aiFor(m, me, mem = {}) {
  const foe = foeOf(m, me);
  const d = Math.hypot(foe.x - me.x, foe.y - me.y);
  const reach = { whip: 230, bolt: 430, cone: 230, projectile: 560 }[me.styles.basic] || 500;
  const sst = me.styles.special, inRange = sst === 'cone' ? d < 230 : sst === 'beam' ? d < 600 : d < 480;
  const hard = mem.hard ? 1.6 : mem.level === 'easy' ? 0.55 : mem.level === 'hard' ? 1.45 : 1; // CPU difficulty; mythic wild Monstars fight smarter
  return { orb: (me.orb || 0) >= 100 && d < 600 && Math.random() < 0.05 * hard, mega: me.ult >= 100 && d < 520 && Math.random() < 0.06 * hard, mx: 0, my: 0, ax: 0, ay: 0, atk: d < reach && Math.random() < 0.45 * hard, sp: inRange && Math.random() < 0.05 * hard, dash: hard > 1.2 && foe.castT < 0.15 && Math.random() < 0.3,
    guard: me.hurtT > 0.3 && Math.random() < 0.03 * hard, asc: !!me.aura && me.hp < me.maxHp * 0.8, sw: -1 };
}

export { Monstar };
export const applyStatusForTest = applyStatus;
