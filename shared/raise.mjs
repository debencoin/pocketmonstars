// Raise: look after any of your Monstars (bought, gifted, bred or caught in the wild) like a virtual pet, and it levels up.
// Four care meters (Food, Joy, Energy, Hygiene, 0-100) drop in real time, even while the game is closed (up to two weeks).
// Feeding, play, training, petting, baths and sleep keep them up; every act of care gives EXP, more when the Monstar is well
// looked after and trusts you (Bond). A meter left at 10 or below is a slip-up: slip-ups cut the care EXP until they wear off.
// Coming back every day builds a streak with a daily bonus. Care EXP has a daily cap per Monstar (about a level and a half a day),
// so battles stay the main way to grow. The server runs all of this; the minigame scores are clamped.
import { expToNext } from './monstars.mjs';

// ---------- Tame difficulty: every species its own; the founder's special Monstars hardest of all, each one different ----------
// 1 = an easy Common, 3 = the hardest. It sets the Bond needed to tame it, how often it backs away while wild, how much raising
// each level needs, and how much its raised value grows.
const SPECIAL = { 'God Particle': 3.0, COVO: 3.0, COVA: 2.95, Kena: 2.9, ANU: 3.0, Enki: 2.85, Jachin: 2.9, Boaz: 3.0, 'Obsidian Nexus': 2.95, Rikkolo: 2.65, Voltz: 2.35,
  Vulkar: 2.55, Karnolith: 2.6, Aeralon: 2.5, Terra: 2.3, Pyra: 2.35, Zephyria: 2.4, Nexus: 2.5 };
const TIER_D = { Common: 1.0, Uncommon: 1.15, Rare: 1.35, Epic: 1.6, Mythic: 1.9, Divine: 2.1 };
export function difficultyOf(sp) {
  if (!sp) return 1; if (SPECIAL[sp.name] != null) return SPECIAL[sp.name];
  const j = (hash('d:' + sp.name) % 100) / 100; // a little different for every species
  let d;
  if (sp.boss) d = 2.4 + j * 0.4; else if (sp.unique || sp.god) d = 2.3 + j * 0.4; else if (sp.starter) d = 1.0 + j * 0.1;
  else if (sp.legendary || sp.master || sp.aura || sp.elite) d = 1.9 + j * 0.4; else d = (TIER_D[sp.tier] ?? 1.2) + (j - 0.5) * 0.12;
  return +Math.min(3, Math.max(1, d)).toFixed(2);
}
export const tameAtFor = d => Math.round(20 * d); // Bond needed: 20 for an easy one, 60 for the hardest
export const DIFF_LABEL = d => d >= 2.75 ? 'Legendary' : d >= 2.3 ? 'Very hard' : d >= 1.8 ? 'Hard' : d >= 1.3 ? 'Medium' : 'Easy';
/** raising needed to unlock the next level (care points), harder for harder Monstars */
export const careNeed = (level, d = 1) => Math.ceil((5 + level * 0.6) * d);

export const STATS = ['food', 'joy', 'energy', 'hygiene'];
export const BERRIES = [
  { id: 'ember', name: 'Ember Berry', col: '#ff5a1f' }, { id: 'tide', name: 'Tide Berry', col: '#3a9aff' }, { id: 'grove', name: 'Grove Berry', col: '#4caa3a' },
  { id: 'spark', name: 'Spark Berry', col: '#ffd23f' }, { id: 'frost', name: 'Frost Berry', col: '#9ae8ff' },
];
export const HOUR = 3_600_000, DAY = 24 * HOUR;
const MAX_GAP = 14 * DAY;
// per real hour
const DECAY = { food: 5, joy: 4, energy: 3, hygiene: 2 };
export const COOLDOWN = { feed: 45_000, candy: 120_000, play: 90_000, train: 90_000, pet: 4_000, bath: 60_000, sleep: 3_000 };
export const PLAY_MAX = 20, TRAIN_MAX = 40; // best minigame scores the server accepts
// Taming: every Monstar starts wild at heart. Until its Bond reaches TAME_AT it may back away from you, it will not train, and
// care gives less EXP. Feeding (its favourite most of all), play and petting build the Bond.
export const TAME_AT = 30; // (the default; each species has its own: tameAtFor(difficultyOf(species)))
// Training drills: each builds its own rank (Power, Guard, Speed, Energy: practising its power moves) and costs a different mix of Energy, Food and Hygiene
export const DRILLS = { power: { name: 'Power drill', note: 'Strike the training stone', cost: { energy: 14, food: 8, hygiene: 6 } },
  guard: { name: 'Guard drill', note: 'Block the falling rocks', cost: { energy: 12, food: 6, hygiene: 4 } },
  speed: { name: 'Speed drill', note: 'Dash to the glowing marks', cost: { energy: 16, food: 6, hygiene: 6 } },
  energy: { name: 'Energy drill', note: 'Practise its power moves on the sky runes', cost: { energy: 18, food: 5, hygiene: 3 } } };
export const rankOf = pts => Math.floor(Math.sqrt((pts || 0) / 12));

const clamp = (v, a = 0, b = 100) => Math.max(a, Math.min(b, v));
const dayOf = t => Math.floor((t - 7 * HOUR) / DAY); // days roll over at 7am UTC (midnight in Arizona)
const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
/** each Monstar secretly loves one berry flavour */
export const favOf = serial => BERRIES[hash('fav:' + serial) % BERRIES.length].id;
/** how much care EXP a Monstar of this level can earn in one day */
export const dailyCap = level => Math.round(expToNext(Math.max(1, level)) * 1.5);

export function fresh(now = Date.now()) {
  return { food: 80, joy: 80, energy: 90, hygiene: 90, bond: 0, mess: 0, messAcc: 0, asleep: false, slips: 0, low: {}, t: now, tamed: false, cp: 0, cpToday: 0, train: { power: 0, guard: 0, speed: 0, energy: 0 },
    day: dayOf(now), gained: 0, streak: 0, lastDay: null, cd: {}, petsToday: 0, made: now };
}

/** advance the meters to `now` (real time passes while the game is closed, up to two weeks) */
export function tick(s, now = Date.now()) {
  let left = Math.min(MAX_GAP, Math.max(0, now - s.t)); s.t = now;
  while (left > 0) { // in steps of up to 10 minutes so sleep, slip-ups and mess happen at the right moments
    const dt = Math.min(left, 10 * 60_000), h = dt / HOUR; left -= dt;
    const slow = s.asleep ? 0.5 : 1;
    s.food = clamp(s.food - DECAY.food * h * slow);
    s.joy = clamp(s.joy - DECAY.joy * h * slow);
    s.energy = clamp(s.energy + (s.asleep ? 15 * h : -DECAY.energy * h));
    s.hygiene = clamp(s.hygiene - (DECAY.hygiene + s.mess * 3) * h);
    if (!s.asleep) { s.messAcc += h; if (s.messAcc >= 4) { s.messAcc -= 4; s.mess = Math.min(3, s.mess + 1); } }
    if (s.asleep && s.energy >= 100) s.asleep = false; // wakes up rested
    for (const k of STATS) { if (s[k] <= 10 && !s.low[k]) { s.low[k] = 1; s.slips++; } if (s[k] >= 30) s.low[k] = 0; }
  }
  const d = dayOf(now);
  if (d !== s.day) { s.slips = Math.max(0, s.slips - (d - s.day)); s.day = d; s.gained = 0; s.petsToday = 0; s.cpToday = 0; } // slip-ups wear off a day at a time
  return s;
}

/** care quality 0.35..1.3: well fed, happy, rested and clean, with a strong bond and few slip-ups */
export function quality(s) {
  const avg = STATS.reduce((a, k) => a + s[k], 0) / 400;
  return Math.max(0.3, (0.45 + 0.55 * avg) * (1 + s.bond / 330) * Math.max(0.5, 1 - s.slips * 0.08) * (s.tamed ? 1 : 0.6));
}
export const mood = s => !s.tamed && !s.asleep ? 'Wild' : s.asleep ? 'Sleeping' : s.food <= 20 ? 'Hungry' : s.energy <= 20 ? 'Tired' : s.hygiene <= 25 || s.mess >= 2 ? 'Messy' : s.joy <= 25 ? 'Sad' : quality(s) > 1.05 ? 'Thriving' : 'Happy';

/**
 * One act of care. Returns { exp, msg } and changes `s`. `level` is the Monstar's level now (for the daily cap).
 * act: feed (item: a berry id, or 'candy'), play (score 0..PLAY_MAX), train (score 0..TRAIN_MAX), pet, bath, sleep (toggle)
 */
export function act(s, a, { item, score = 0, drill = 'power', level = 1, serial, now = Date.now(), rnd = Math.random, diff = 1 } = {}) {
  const tameAt = tameAtFor(diff); let pts = 0;
  tick(s, now); s.train ||= {}; s.train.energy ??= 0;
  const key = a === 'feed' && item === 'candy' ? 'candy' : a;
  if (!(key in COOLDOWN)) throw Error('Unknown care action.');
  if ((s.cd[key] || 0) > now) throw Error(`Not yet: try again in ${Math.ceil((s.cd[key] - now) / 1000)}s.`);
  if (s.asleep && a !== 'sleep' && a !== 'pet') throw Error('Shh, it is asleep. Wake it up first.');
  const cap = dailyCap(level), q = quality(s); let base = 0, msg = '';
  if (a === 'feed') {
    if (item === 'candy') { if (s.food >= 98 && s.joy >= 98) throw Error('It is full and happy already.'); s.joy = clamp(s.joy + 20); s.food = clamp(s.food + 5); base = 0.02; msg = 'Star Candy! Joy +20'; }
    else { const b = BERRIES.find(x => x.id === item); if (!b) throw Error('Pick a berry.');
      if (s.food >= 95) throw Error('It is full. Try again later.');
      const fav = favOf(serial) === b.id, hungry = s.food < 60;
      s.food = clamp(s.food + (fav ? 40 : 25)); s.joy = clamp(s.joy + (fav ? 12 : 3)); if (fav) s.bond = clamp(s.bond + 1);
      base = (hungry ? 0.06 : 0.03) * (fav ? 1.5 : 1); pts = hungry ? (fav ? 2 : 1) : 0.5; msg = fav ? `It LOVES the ${b.name}!` : `Ate the ${b.name}.`; }
  } else if (a === 'play') {
    if (s.energy < 12) throw Error('Too tired to play. Let it sleep.');
    const sc = clamp(Math.floor(Number(score) || 0), 0, PLAY_MAX);
    s.joy = clamp(s.joy + 8 + sc * 0.8); s.energy = clamp(s.energy - 10); s.food = clamp(s.food - 4); s.bond = clamp(s.bond + 1);
    base = 0.03 + 0.12 * sc / PLAY_MAX; pts = 1 + 2 * sc / PLAY_MAX; msg = `Caught ${sc} orbs!`;
  } else if (a === 'train') {
    if (!s.tamed) throw Error(`It is still wild and won't train with you. Tame it first (Bond ${Math.floor(s.bond)} / ${tameAt}).`);
    const D = DRILLS[drill]; if (!D) throw Error('Pick a drill.');
    if (s.energy < D.cost.energy + 1) throw Error('Too tired to train. Let it sleep.'); if (s.food < 10) throw Error('Too hungry to train. Feed it first.');
    const sc = clamp(Math.floor(Number(score) || 0), 0, TRAIN_MAX), r0 = rankOf(s.train[drill]);
    for (const [k, v] of Object.entries(D.cost)) s[k] = clamp(s[k] - v); s.joy = clamp(s.joy + 3);
    s.train[drill] += sc; const r1 = rankOf(s.train[drill]);
    base = 0.04 + 0.16 * sc / TRAIN_MAX; pts = 1 + 3 * sc / TRAIN_MAX; msg = `${D.name}: ${sc}!` + (r1 > r0 ? ` ${D.name.split(' ')[0]} rank ${r1}!` : '');
  } else if (a === 'pet') {
    if (!s.tamed && !s.asleep && s.bond < tameAt / 2 && rnd() < 0.2 + 0.15 * (diff - 1)) { s.cd.pet = now + COOLDOWN.pet; return { exp: 0, msg: 'It backs away from you. Keep trying: feed it and play with it.' }; }
    s.joy = clamp(s.joy + 4); if (s.petsToday < 12) { s.bond = clamp(s.bond + 1); s.petsToday++; base = 0.01; pts = 0.25; } msg = s.asleep ? 'It smiles in its sleep.' : s.tamed ? 'It loves that!' : 'It lets you pet it...';
  } else if (a === 'bath') {
    if (s.hygiene >= 95 && !s.mess) throw Error('It is already clean.');
    base = s.hygiene < 60 || s.mess ? 0.05 : 0.01; pts = s.hygiene < 60 || s.mess ? 1 : 0; s.hygiene = 100; s.mess = 0; s.joy = clamp(s.joy + 2); msg = 'Squeaky clean!';
  } else if (a === 'sleep') {
    if (!s.asleep && s.energy >= 90) throw Error('It is not tired.');
    s.asleep = !s.asleep; msg = s.asleep ? 'Good night.' : 'Good morning!'; base = 0;
  }
  s.cd[key] = now + COOLDOWN[key];
  // the daily streak: the first care of each day
  let bonus = 0;
  if (s.lastDay !== s.day) { s.streak = s.lastDay === s.day - 1 ? s.streak + 1 : 1; s.lastDay = s.day; bonus = Math.min(0.25, 0.08 + s.streak * 0.02); msg += ` Day ${s.streak} streak!`; }
  if (!s.tamed && s.bond >= tameAt) { s.tamed = true; bonus += 0.15; msg += ' TAMED! It trusts you now.'; }
  const exp = Math.max(0, Math.min(cap - s.gained, Math.round(cap * (base * q + bonus))));
  s.gained += exp;
  // raising points toward unlocking the next level (half while it is still wild), at most two levels' worth a day
  pts = Math.min(pts * (s.tamed ? 1 : 0.5), Math.max(0, careNeed(level, diff) * 2 - (s.cpToday || 0))); s.cpToday = (s.cpToday || 0) + pts; s.cp = (s.cp || 0) + pts;
  return { exp, msg, pts };
}

/** what the player sees */
/**
 * Unlock levels with the raising points: one level at a time, and only up to one level past where its EXP has got it
 * (a Monstar needs both battle/care EXP and raising for every level). Returns the new unlocked level (the cap).
 */
export function unlock(s, careLv, expLevel, diff = 1) {
  let lv = Math.max(1, careLv || 1), up = 0;
  while (lv < 100 && lv <= expLevel && s.cp >= careNeed(lv, diff)) { s.cp -= careNeed(lv, diff); lv++; up++; }
  s.cp = Math.min(s.cp, careNeed(lv, diff)); return { lv, up };
}

/**
 * Raised value in SOL: what raising has added to it. Starts from what the species is worth (its market price, or its rarity),
 * then grows with its level, being tamed, its Bond, its training ranks and the daily streak, and with how hard it is to tame.
 * Slip-ups take a little off. An estimate shown in the game and on the NFT, not a price anyone has to pay.
 */
const TIER_SOL = { Common: 0.02, Uncommon: 0.04, Rare: 0.08, Epic: 0.15, Mythic: 0.3, Divine: 0.5 };
export function valueOf(sp, level, s, diff = difficultyOf(sp)) {
  const base = sp?.drop?.priceLamports ? Number(sp.drop.priceLamports) / 1e9 : Math.max(TIER_SOL[sp?.tier] ?? (sp?.legendary ? 0.5 : 0.05), diff >= 2 ? 0.1 * diff * diff : 0);
  const ranks = Object.values(s?.train || {}).reduce((a, v) => a + rankOf(v), 0);
  const k = (1 + (level - 1) * 0.04) * (s?.tamed ? 1.25 : 1) * (1 + (s?.bond || 0) / 400) * (1 + ranks * 0.04) * (1 + Math.min(30, s?.streak || 0) * 0.01) * (1 - Math.min(5, s?.slips || 0) * 0.03) * (0.7 + 0.3 * diff);
  return { sol: +(base * k).toFixed(3), base: +base.toFixed(3), mult: +k.toFixed(2) };
}

export function view(s, level, serial, extra = {}) {
  return { food: Math.round(s.food), joy: Math.round(s.joy), energy: Math.round(s.energy), hygiene: Math.round(s.hygiene), bond: Math.round(s.bond), mess: s.mess,
    asleep: s.asleep, slips: s.slips, streak: s.streak, mood: mood(s), quality: +quality(s).toFixed(2), today: s.gained, cap: dailyCap(level), cd: s.cd,
    fav: s.bond >= 25 ? favOf(serial) : null, tamed: !!s.tamed, tameAt: tameAtFor(extra.diff || 1), diff: extra.diff || 1, diffLabel: DIFF_LABEL(extra.diff || 1),
    cp: +(s.cp || 0).toFixed(1), cpNeed: careNeed(extra.careLv || level, extra.diff || 1), careLv: extra.careLv || level, locked: !!extra.locked, value: extra.value || null,
    train: Object.fromEntries(Object.entries(s.train || {}).map(([k, v]) => [k, { pts: v, rank: rankOf(v), next: 12 * (rankOf(v) + 1) ** 2 }])) }; // you learn its favourite berry once it trusts you
}
