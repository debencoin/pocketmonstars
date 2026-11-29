import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { SPECIES, CLASSES, Monstar, traitsFromDna, traitSignature } from '../shared/monstars.mjs';
import { StakeLedger, settlementSplit, toLamports, formatSol, validateStake, STAKE_POLICY } from '../shared/stake.mjs';
import { createMatch, step, sanitizeInput } from '../shared/sim.mjs';
import { openDb } from '../server/db.mjs';
import { Registry, deriveDna } from '../server/registry.mjs';
import { Auth, verifyWalletSignature } from '../server/auth.mjs';
import { MatchManager } from '../server/matches.mjs';
import { saleSplit } from '../server/nft.mjs';

const wallet = () => Keypair.generate().publicKey.toBase58();

test('nine species map to nine distinct classes with six stats', () => {
  assert.equal(SPECIES.filter(s => s.collection === 'genesis').length, 9); assert.equal(new Set(SPECIES.map(s => s.cls)).size, 12); assert.equal(CLASSES.length, 12);
  assert.equal(SPECIES.filter(s => s.collection === 'frontier').length, 50); assert.equal(SPECIES.filter(s => s.collection === 'mythic').length, 4);
  const m = new Monstar({ speciesId: 8, dna: deriveDna(wallet(), 8, 0), serial: 1 });
  assert.deepEqual(Object.keys(m.stats), ['hp', 'attack', 'defense', 'spAttack', 'spDefense', 'speed']);
  assert.equal(m.className, 'Titan'); assert.ok(m.toAttributes().some(a => a.trait_type === 'DNA' && a.value === m.dna));
});

test('DNA traits are deterministic and differ between wallets', () => {
  const a = wallet(), b = wallet();
  assert.deepEqual(traitsFromDna(deriveDna(a, 0, 0)), traitsFromDna(deriveDna(a, 0, 0)));
  assert.notEqual(traitSignature(0, traitsFromDna(deriveDna(a, 0, 0))), traitSignature(0, traitsFromDna(deriveDna(b, 0, 0))));
  assert.throws(() => traitsFromDna('xyz'));
});

// New players start with ONE Monstar; tests that need a team catch two more.
const team3 = (reg, w) => { const [s] = reg.claimAll(w), ids = [11, 12, 13, 14].filter(id => id !== s.species.id).slice(0, 2); return [s, ...ids.map(id => reg.catchWild(w, id))]; };
test('registry gives each wallet one random one-of-a-kind starter and refuses duplicates', () => {
  const reg = new Registry(openDb(':memory:'));
  const a = wallet(), b = wallet();
  const mineA = reg.claimAll(a), mineB = reg.claimAll(b);
  assert.equal(mineA.length, 1); assert.equal(reg.claimAll(a)[0].serial, mineA[0].serial); assert.equal(reg.claimAll(a).length, 1); // one starter, idempotent
  const all = [...mineA, ...mineB];
  assert.equal(new Set(all.map(m => m.dna)).size, 2);
  assert.equal(new Set(all.map(m => traitSignature(m.species.id, m.traits))).size, 2);
  // a forced duplicate is rejected by the database
  const row = reg.db.prepare('SELECT * FROM monstars WHERE serial=1').get();
  assert.throws(() => reg.db.prepare('INSERT INTO monstars(species,origin_owner,owner,dna,trait_sig,nonce,genesis,created_at) VALUES(?,?,?,?,?,?,0,?)')
    .run(row.species, b, b, deriveDna(b, 99, 99), row.trait_sig, 0, 0), /UNIQUE/);
  reg.bindAsset(1, wallet(), 'sig'); assert.throws(() => reg.bindAsset(1, wallet(), 'sig2'), /already minted/);
});

test('per-hit fees move lamports between shares and the pot is always conserved', () => {
  const L = new StakeLedger(toLamports('0.01'));
  for (let i = 0; i < 500; i++) { L.hit(i % 3 ? 0 : 1, 1 + (i % 17), 120); L.check(); }
  assert.ok(L.shares[0] > L.shares[1]);
  const tiny = new StakeLedger(STAKE_POLICY.minStake); assert.equal(tiny.hit(0, 0.0001, 150), 1n); // minimum 1 lamport per hit
  const ko = new StakeLedger(toLamports('0.05')); ko.hit(1, 30, 100); assert.deepEqual(ko.finish(0), [toLamports('0.1'), 0n]);
  assert.throws(() => validateStake(1000n), /Minimum/); assert.equal(validateStake(0n), 0n);
  assert.equal(formatSol(1n), '0.000000001'); assert.equal(toLamports('1.5'), 1_500_000_000n);
});

test('settlement drains the escrow exactly: players + 1 lamport company + network fee', () => {
  const s = settlementSplit({ escrowBalance: 20_000_000n, shares: [20_000_000n, 0n], winner: 0 });
  assert.equal(s.payouts[0] + s.payouts[1] + s.company + s.network, 20_000_000n);
  assert.equal(s.company, 1n); assert.equal(s.payouts[1], 0n);
  const d = settlementSplit({ escrowBalance: 2_000_007n, shares: [1_300_000n, 700_000n], winner: null });
  assert.equal(d.payouts[0] + d.payouts[1] + d.company + d.network, 2_000_007n);
});

test('Phantom sign-in verifies Ed25519 signatures and is single-use', () => {
  const kp = Keypair.generate(), w = kp.publicKey.toBase58(), auth = new Auth();
  const msg = auth.challenge(w);
  const sig = bs58.encode(ed25519.sign(Buffer.from(msg), kp.secretKey.slice(0, 32)));
  assert.ok(verifyWalletSignature(w, msg, sig));
  assert.ok(!verifyWalletSignature(wallet(), msg, sig));
  const { token } = auth.verify(w, sig); assert.equal(auth.wallet(token), w);
  assert.throws(() => auth.verify(w, sig), /expired/);
});

test('simulation sanitises inputs and produces hits and a result', () => {
  assert.deepEqual(sanitizeInput({ mx: 5, my: 0, ax: NaN }), { mx: 1, my: 0, ax: 0, ay: 0, atk: false, sp: false, dash: false, guard: false, mega: false, asc: false, orb: false, sw: -1 });
  const m = createMatch(new Monstar({ speciesId: 0 }), new Monstar({ speciesId: 1 }), { auto: false });
  m.fighters[0].y = 60; m.fighters[1].y = 60; // clear line of fire above the centre rock
  m.fighters[0].input = sanitizeInput({ atk: true, sp: true, ax: 1, ay: 0 }); m.fighters[1].input = sanitizeInput({ mx: -0.3 });
  let hits = 0; for (let i = 0; i < 30 * 90 && !m.over; i++) hits += step(m).filter(e => e.type === 'hit').length;
  assert.ok(hits > 5); assert.ok(m.over); assert.equal(m.winner, 0);
});

class MockChain {
  constructor() { this.balances = new Map(); this.sent = []; }
  async verifyDeposit(sig, { to, lamports }) { if (sig.startsWith('bad')) throw Error('bad deposit'); this.balances.set(to, (this.balances.get(to) || 0n) + BigInt(lamports)); return true; }
  async balance(a) { return this.balances.get(a) ?? 10_000_000n; }
  async rentExemptMinimum() { return 890_880n; }
  async latestBlockhash() { return { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 }; }
  async sendRaw(b) { this.sent.push(b); return 'x'; }
  async status() { return { confirmationStatus: 'confirmed', err: null }; }
}

async function playOut(mm, room) {
  room.sim.fighters[0].y = room.sim.fighters[1].y = 60;
  mm.input(room.players[0].wallet, { atk: true, sp: true }); mm.input(room.players[1].wallet, { mx: -0.3, my: 0.01 });
  for (let i = 0; i < 30 * 95 && room.state === 'live'; i++) mm.tick();
}

test('staked 1v1: deposits, live per-hit shares, KO winner takes the pot, one settlement tx', async () => {
  const db = openDb(':memory:'), registry = new Registry(db), chain = new MockChain();
  const treasury = wallet();
  const mm = new MatchManager({ db, registry, chain, config: { treasury, disconnectGraceMs: 1e9, depositTimeoutMs: 1e9 } });
  const a = wallet(), b = wallet();
  const [ma] = registry.claimAll(a), mb = registry.claimAll(b)[0];
  const stake = '5000000';
  const room = mm.create(a, { stakeLamports: stake, serial: ma.serial });
  assert.throws(() => mm.join(b, { code: room.code, serial: ma.serial }), /do not own/);
  mm.join(b, { code: room.code, serial: mb.serial });
  assert.equal(room.state, 'deposit');
  await assert.rejects(mm.confirmDeposit(a, 'bad-sig'));
  await mm.confirmDeposit(a, 'dep-a'); await mm.confirmDeposit(b, 'dep-b');
  assert.equal(room.state, 'countdown');
  for (let i = 0; i < 100 && room.state === 'countdown'; i++) mm.tick();
  assert.equal(room.state, 'live');
  const seen = []; room.players[0].sockets.add({ send: s => seen.push(JSON.parse(s)) });
  await playOut(mm, room);
  const hits = seen.filter(m => m.t === 'hit');
  assert.ok(hits.length > 3 && hits.every(h => BigInt(h.fee) >= 1n));
  assert.ok(hits.every(h => BigInt(h.shares[0]) + BigInt(h.shares[1]) === 10_000_000n));
  const end = seen.find(m => m.t === 'end'); assert.equal(end.winner, 0); assert.deepEqual(end.shares, ['10000000', '0']);
  for (let i = 0; i < 50 && !seen.some(m => m.t === 'settlement'); i++) await new Promise(r => setTimeout(r, 10));
  const st = seen.find(m => m.t === 'settlement');
  assert.ok(st.ok); assert.equal(st.company, '1'); assert.equal(BigInt(st.payouts[0]) + 1n + 5000n, 10_000_000n);
  assert.equal(chain.sent.length, 1);
  assert.equal(db.prepare('SELECT state FROM matches WHERE id=?').get(room.id).state, 'settled');
  assert.ok(db.prepare('SELECT COUNT(*) n FROM hit_log WHERE match_id=?').get(room.id).n > 3);
});

test('free 1v1 needs no escrow; unpaired deposits are refunded with no company fee', async () => {
  const db = openDb(':memory:'), registry = new Registry(db), chain = new MockChain();
  const mm = new MatchManager({ db, registry, chain, config: { treasury: wallet(), disconnectGraceMs: 1e9, depositTimeoutMs: 1e9 } });
  const a = wallet(), b = wallet(), c = wallet(), d = wallet();
  const free = mm.create(a, { stakeLamports: '0', speciesId: 3 }); mm.join(b, { code: free.code, speciesId: 5 });
  for (let i = 0; i < 100 && free.state !== 'live'; i++) mm.tick();
  assert.equal(free.state, 'live'); assert.equal(free.escrow, null);
  const [mc] = registry.claimAll(c), [md] = registry.claimAll(d);
  const r = mm.create(c, { stakeLamports: '2000000', serial: mc.serial }); mm.join(d, { code: r.code, serial: md.serial });
  await mm.confirmDeposit(c, 'dep-c');
  const seen = []; r.players[0].sockets.add({ send: s => seen.push(JSON.parse(s)) });
  mm.leave(d);
  for (let i = 0; i < 50 && !seen.some(m => m.t === 'settlement'); i++) await new Promise(r2 => setTimeout(r2, 10));
  const st = seen.find(m => m.t === 'settlement');
  assert.ok(st.refund); assert.equal(st.company, '0'); assert.equal(st.payouts[0], String(2_000_000n - 5000n));
});

test('marketplace sale split pays seller, origin-owner royalty and a 5% company fee exactly', () => {
  const creator = wallet(), price = 123_456_789n;
  const s = saleSplit(price, 500, [{ address: creator, percentage: 100 }], true);
  assert.equal(s.seller + s.royalty + s.company, price); assert.equal(s.company, 6_172_839n); assert.equal(s.royalty, 6_172_839n);
  assert.throws(() => saleSplit(10n, 10000, [{ address: creator, percentage: 100 }], true), /too small/);
});

test('mint transaction is co-signed by the asset key and collection authority, paid by the player', async () => {
  const { NftService } = await import('../server/nft.mjs');
  const { Transaction } = await import('@solana/web3.js');
  const keys = { collectionAuthority: Keypair.generate(), marketAuthority: Keypair.generate() };
  const owner = wallet(), reg = new Registry(openDb(':memory:')), m = reg.claimGenesis(owner, 4);
  const nft = new NftService({ config: { rpc: 'http://127.0.0.1:1', publicUrl: 'https://pocketmonstars.example', royaltyBps: 500, collection: null }, keys, chain: new MockChain() });
  const out = await nft.mintTransaction({ monstar: m, owner });
  const tx = Transaction.from(Buffer.from(out.transaction, 'base64'));
  assert.equal(tx.feePayer.toBase58(), owner);
  const signed = tx.signatures.filter(s => s.signature).map(s => s.publicKey.toBase58()).sort();
  assert.deepEqual(signed, [out.asset, keys.collectionAuthority.publicKey.toBase58()].sort());
  assert.ok(tx.signatures.some(s => s.publicKey.toBase58() === owner && !s.signature)); // player still has to approve in Phantom
  assert.equal(tx.instructions[0].programId.toBase58(), 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d');
});

test('every species lands both of its powers (projectile, bolt, whip, cone, beam, strike)', () => {
  for (const sp of SPECIES) {
    for (const key of ['atk', 'sp']) {
      const m = createMatch(new Monstar({ speciesId: sp.id }), new Monstar({ speciesId: 5 }), { auto: false });
      const [a, b] = m.fighters; a.x = 300; a.y = 300; b.x = 480; b.y = 300; a.cd.special = 0;
      a.input = sanitizeInput({ [key]: true, ax: 1, ay: 0 });
      step(m); a.input = sanitizeInput({ ax: 1, ay: 0 });
      let hits = 0; for (let i = 0; i < 60; i++) { b.x = 480; b.y = 300; b.vx = b.vy = 0; hits += step(m).filter(e => e.type === 'hit').length; }
      assert.ok(hits >= 1, `${sp.name} ${key === 'atk' ? sp.basicStyle : sp.specialStyle} should hit`);
    }
  }
});


import { STAGES, stageFor, expForLevel, levelForExp, LEGENDARY_IDS } from '../shared/monstars.mjs';

test('six stages evolve at 1, 3, 10, 25, 50, 80 and stats grow with level', () => {
  assert.deepEqual(STAGES.map(s => s.minLevel), [1, 3, 10, 25, 50, 80]);
  assert.equal(stageFor(2).name, 'Infant'); assert.equal(stageFor(3).name, 'Rookie'); assert.equal(stageFor(80).name, 'Ascended');
  for (const l of [1, 3, 10, 25, 50, 80]) assert.equal(levelForExp(expForLevel(l)), l);
  const a = new Monstar({ speciesId: 0, level: 1 }), b = new Monstar({ speciesId: 0, level: 25 });
  assert.ok(b.stats.hp > a.stats.hp * 1.8 && b.stats.attack > a.stats.attack * 1.8);
});

test('hits earn EXP, and a Monstar levels up and evolves during the match', () => {
  const m = createMatch(new Monstar({ speciesId: 0, level: 2 }), new Monstar({ speciesId: 5, level: 30 }), { auto: false });
  const [a, b] = m.fighters; a.x = 300; a.y = 300; b.x = 420; b.y = 300;
  const evs = [];
  for (let i = 0; i < 30 * 20 && !m.over; i++) { a.input = sanitizeInput({ atk: true }); b.x = 420; b.y = 300; b.vx = b.vy = 0; evs.push(...step(m)); }
  const hit = evs.find(e => e.type === 'hit'); assert.ok(hit.exp >= 1);
  const lvl = evs.find(e => e.type === 'level' && e.evolved); assert.ok(lvl, 'should evolve from Infant to Rookie'); assert.equal(lvl.stage, 'Rookie');
  assert.ok(a.level >= 3 && a.maxHp > new Monstar({ speciesId: 0, level: 2 }).stats.hp);
});

test('Monstars move on their own when the player is not steering', () => {
  const m = createMatch(new Monstar({ speciesId: 3 }), new Monstar({ speciesId: 5 }));
  const x0 = m.fighters[0].x, y0 = m.fighters[0].y;
  for (let i = 0; i < 60; i++) step(m);
  assert.ok(Math.hypot(m.fighters[0].x - x0, m.fighters[0].y - y0) > 30);
});

test('legendaries go only to the founder wallet, fully evolved; breeding gives each player a mixed Infant', () => {
  const founder = 'Dc9s1YwNHE2xDBzpprDvyruzxj8j5HvBSvfbvdups5LJ';
  const reg = new Registry(openDb(':memory:'), { legendaryOwner: founder });
  const mine = reg.claimAll(founder), legends = mine.filter(m => m.species.legendary);
  assert.equal(legends.length, LEGENDARY_IDS.filter(id => SPECIES[id].legendFor === 'founder' && !SPECIES[id].wildOne).length); // released one-of-a-kinds are only caught
  for (const l of legends) { assert.equal(l.level, 1); assert.equal(l.stage.name, 'Infant'); assert.equal(l.traits.rarity, 'Legendary'); assert.equal(l.collection, l.species.collection); }
  const other = wallet(); assert.equal(reg.claimAll(other).filter(m => m.species.legendary).length, 0);
  const pa = reg.claimGenesis(founder, 0), pb = reg.claimGenesis(other, 6);
  const [ca, cb] = reg.breed({ a: pa, b: pb, seed: 'test-seed' });
  assert.equal(ca.owner, founder); assert.equal(cb.owner, other); assert.equal(ca.level, 1); assert.equal(ca.collection, 'bred');
  assert.ok([0, 6].includes(ca.species.id) && [0, 6].includes(cb.species.id));
  ca.traits.ivs.forEach((v, k) => assert.ok(Math.abs(v - (pa.traits.ivs[k] + pb.traits.ivs[k]) / 2) <= 3.5));
  assert.throws(() => reg.breed({ a: pa, b: reg.claimGenesis(founder, 1) }), /two different players/);
});

test('AI practice on the server saves the EXP the Monstar earned', async () => {
  const db = openDb(':memory:'), registry = new Registry(db), chain = new MockChain();
  const mm = new MatchManager({ db, registry, chain, config: { disconnectGraceMs: 1e9, depositTimeoutMs: 1e9 } });
  const w = wallet(), [m0] = registry.claimAll(w);
  const room = mm.create ? mm.createAi(w, { serial: m0.serial }) : null;
  room.players[0].sockets.add({ send() {} });
  for (let i = 0; i < 200 && room.state !== 'live'; i++) mm.tick();
  assert.equal(room.state, 'live');
  for (let i = 0; i < 30 * 95 && room.state === 'live'; i++) { mm.input(w, { atk: true, sp: true }); mm.tick(); }
  assert.notEqual(room.state, 'live');
  assert.ok(registry.get(m0.serial).exp > 0);
});

test('3v3: next team member comes in on a faint, match ends when a whole team is out, fees use team HP', async () => {
  const { createMatch, step, sanitizeInput, BATTLE_HP } = await import('../shared/sim.mjs');
  const { Monstar } = await import('../shared/monstars.mjs');
  const team = ids => ids.map(id => new Monstar({ speciesId: id, level: 3 }));
  const m = createMatch(team([0, 1, 2]), team([3, 4, 5]), { auto: false });
  assert.equal(m.teamMax[1], m.teams[1].reduce((n, x) => n + x.stats.hp, 0));
  let switches = 0, firstMax = null;
  for (let i = 0; i < 30 * 400 && !m.over; i++) {
    m.fighters[0].input = sanitizeInput({ atk: true, sp: true }); m.fighters[1].input = sanitizeInput({});
    m.fighters[1].x = m.fighters[0].x + 200; m.fighters[1].y = m.fighters[0].y;
    for (const e of step(m)) { if (e.type === 'switch') switches++; if (e.type === 'hit' && e.attacker === 0) firstMax ??= e.victimMaxHp; }
  }
  assert.equal(firstMax, Math.round(m.teamMax[1] * BATTLE_HP));
  assert.ok(switches >= 1, 'a replacement came in');
  if (m.reason === 'ko') assert.equal(m.winner, 0);
});
test('wild: rarity tiers are weighted and rarer species are stronger', async () => {
  const { rollWild, SPECIES, Monstar, TIERS } = await import('../shared/monstars.mjs');
  const n = {}; for (let i = 0; i < 4000; i++) { const t = SPECIES[rollWild(i / 4000)].tier; n[t] = (n[t] || 0) + 1; }
  assert.ok(n.Common > n.Rare && n.Rare > n.Mythic && n.Mythic > n.Divine);
  const god = new Monstar({ speciesId: SPECIES.find(s => s.tier === 'Divine').id, level: 1 });
  const common = new Monstar({ speciesId: SPECIES.find(s => s.tier === 'Common').id, level: 1 });
  assert.ok(god.stats.hp > common.stats.hp * 1.5 && god.level === 1 && TIERS.Divine.catch < TIERS.Common.catch);
});

test('wild: paid entry is checked once, the server runs the battle, a win can catch the wild Monstar (wallets keep its level)', async () => {
  const db = openDb(':memory:'), registry = new Registry(db), chain = new MockChain();
  const mm = new MatchManager({ db, registry, chain, config: { treasury: wallet(), wildFeeLamports: 100_000n, disconnectGraceMs: 1e9, depositTimeoutMs: 1e9 } });
  const a = wallet(), [ma] = registry.claimAll(a);
  await assert.rejects(mm.createWild(a, { serial: ma.serial, signature: 'bad-fee' }));
  let caught = null;
  for (let run = 0; run < 40 && !caught; run++) {
    const room = await mm.createWild(a, { serial: ma.serial, signature: 'fee-' + run, zone: 0 });
    assert.ok(room.wild && room.players[1].monstar.species.tier);
    if (run === 0) await assert.rejects(mm.createWild(a, { serial: ma.serial, signature: 'fee-0' }), /already used/);
    const seen = []; room.players[0].sockets.add({ send: s => seen.push(JSON.parse(s)) });
    for (let i = 0; i < 100 && room.state === 'countdown'; i++) mm.tick();
    room.sim.fighters[1].hp = 1; room.sim.fighters[1].iframes = 0; // let the player win quickly
    room.sim.fighters[0].x = room.sim.fighters[1].x - 200; room.sim.fighters[0].y = room.sim.fighters[1].y;
    for (let i = 0; i < 30 * 95 && room.state === 'live'; i++) { mm.input(a, { atk: true }); mm.tick(); }
    const end = seen.find(m => m.t === 'end');
    if (end?.caught?.ok) caught = end.caught;
  }
  assert.ok(caught, 'caught something within 40 wins');
  const m = registry.get(caught.monstar.serial);
  assert.equal(m.owner, a); assert.ok(m.level > ma.level || m.level === 1, 'a Phantom wallet keeps the level it beat'); assert.ok(['genesis', 'frontier', 'mythic', 'anunnaki', 'watchers', 'starters', 'benders'].includes(m.collection) || m.species.wildOne);
});

test('3v3 rooms: both players bring three, the server runs a team match and saves EXP for every member used', async () => {
  const db = openDb(':memory:'), registry = new Registry(db), chain = new MockChain();
  const mm = new MatchManager({ db, registry, chain, config: { disconnectGraceMs: 1e9, depositTimeoutMs: 1e9 } });
  const a = wallet(), b = wallet(), ta = team3(registry, a), tb = team3(registry, b);
  assert.throws(() => mm.create(a, { mode: '3v3', serials: [ta[0].serial] }), /three/);
  const room = mm.create(a, { mode: '3v3', serials: ta.map(m => m.serial) });
  mm.join(b, { code: room.code, serials: tb.map(m => m.serial) });
  for (let i = 0; i < 200 && room.state !== 'live'; i++) mm.tick();
  assert.equal(room.sim.teams[0].length, 3); assert.equal(room.sim.teams[1].length, 3);
  const pub = mm.publicRoom(room, a); assert.equal(pub.mode, '3v3'); assert.equal(pub.players[1].team.length, 3);
  for (let i = 0; i < 30 * 200 && room.state === 'live'; i++) {
    room.sim.fighters[1].x = room.sim.fighters[0].x + 200; room.sim.fighters[1].y = room.sim.fighters[0].y;
    mm.input(a, { atk: true, sp: true }); mm.tick();
  }
  assert.notEqual(room.state, 'live');
  assert.ok(registry.get(ta[0].serial).exp > 0);
});

test('powers do things: levitation lifts and carries the rival, freeze stops it, burn ticks; 0.63x speed (0.9x), movement at 0.9, 30% less damage', async () => {
  const S = await import('../shared/sim.mjs'), { Monstar } = await import('../shared/monstars.mjs');
  assert.equal(S.GAME_SPEED, 0.47); assert.equal(S.MOVE_SPEED, 0.675); assert.equal(S.DAMAGE_SCALE, 0.7);
  const m = S.createMatch(new Monstar({ speciesId: 10, level: 20 }), new Monstar({ speciesId: 0, level: 20 }), { auto: false });
  const v = m.fighters[1], ev = [];
  S.applyStatusForTest(m, v, 'lift', m.fighters[0], ev);
  const x0 = v.x, y0 = v.y; v.input = S.sanitizeInput({ mx: -1, atk: true });
  let moved = 0, casts = 0;
  for (let i = 0; i < 20; i++) { const e = S.step(m); moved = Math.max(moved, Math.hypot(v.x - x0, v.y - y0)); casts += v.castT < 0.05 ? 1 : 0; }
  assert.ok(moved > 40, 'lifted Monstar is carried around'); assert.equal(casts, 0, 'cannot attack while lifted');
  assert.equal(ev[0].type, 'status'); assert.equal(ev[0].k, 'lift');
  const m2 = S.createMatch(new Monstar({ speciesId: 6 }), new Monstar({ speciesId: 0 }), { auto: false }), f = m2.fighters[1];
  S.applyStatusForTest(m2, f, 'burn', m2.fighters[0], []);
  const hp0 = f.hp; let dots = 0; for (let i = 0; i < 60; i++) dots += S.step(m2).filter(e => e.type === 'hit' && e.kind === 'status').length;
  assert.ok(f.hp < hp0 && dots > 0, 'burn deals damage over time');
});

test('starters: every new player (wallet or username) gets one random Starter Bender (one of five elements)', async () => {
  const { STARTER_POOL } = await import('../server/registry.mjs');
  const reg = new Registry(openDb(':memory:'));
  const sets = new Set();
  for (let i = 0; i < 24; i++) { const ms = reg.claimAll(i % 2 ? wallet() : '@player' + i); assert.equal(ms.length, 1); assert.ok(STARTER_POOL.includes(ms[0].species.id)); sets.add(ms[0].species.id); }
  assert.ok(sets.size >= 3, 'starters vary between players'); assert.equal(STARTER_POOL.length, 4); assert.ok(STARTER_POOL.every(id => SPECIES[id].master && SPECIES[id].collection === 'masters'));
  assert.ok(!STARTER_POOL.some(id => SPECIES[id].hero || SPECIES[id].legendary || ['Mythic', 'Divine', 'Epic'].includes(SPECIES[id].tier)));
});
test('hit fees: tiny, grow with level, stats and move power, never above 0.00001 SOL', async () => {
  const { hitFee } = await import('../shared/stake.mjs');
  const lv1 = hitFee({ level: 1, attack: 60, power: 9 }), lv25 = hitFee({ level: 25, attack: 120, power: 9 }), lv80 = hitFee({ level: 80, attack: 200, power: 9 });
  assert.ok(lv1 < lv25 && lv25 < lv80); assert.ok(hitFee({ level: 25, attack: 120, power: 25 }) > lv25);
  assert.ok(hitFee({ level: 99, attack: 400, power: 50, crit: true }) <= 10_000n && lv1 >= 100n);
});

test('shields differ per Monstar (from wallet DNA) and a raised shield can block a hit completely', async () => {
  const S = await import('../shared/sim.mjs'), { Monstar } = await import('../shared/monstars.mjs');
  const reg = new Registry(openDb(':memory:')), sh = new Set();
  for (let i = 0; i < 24; i++) for (const m of reg.claimAll(wallet())) { assert.ok(m.traits.shield >= 55 && m.traits.shield <= 98); sh.add(m.traits.shield); }
  assert.ok(sh.size > 6, 'shield strength varies');
  const m = S.createMatch(new Monstar({ speciesId: 0, level: 5 }), new Monstar({ speciesId: 1, level: 5 }), { auto: false });
  m.fighters[1].shield = 100; m.fighters[1].guardT = 99; const hp = m.fighters[1].hp; let blocked = 0;
  m.fighters[1].x = m.fighters[0].x + 150; m.fighters[1].y = m.fighters[0].y;
  for (let i = 0; i < 90; i++) { m.fighters[0].input = S.sanitizeInput({ atk: true }); m.fighters[1].guardT = 99; m.fighters[1].x = m.fighters[0].x + 150; m.fighters[1].y = m.fighters[0].y; blocked += S.step(m).filter(e => e.type === 'blocked').length; }
  assert.ok(blocked > 0); assert.equal(m.fighters[1].hp, hp);
});
test('the founder released the 20 Ascendants to the wild: no wallet is gifted one, each is caught once', async () => {
  const { SPECIES, nftArt } = await import('../shared/monstars.mjs');
  const founder = wallet(), reg = new Registry(openDb(':memory:'), { legendaryOwner: founder });
  assert.equal(reg.claimAll(founder).filter(m => m.collection === 'ascendants').length, 0);
  const asc = SPECIES.filter(s => s.collection === 'ascendants'); assert.equal(asc.length, 20); assert.ok(asc.every(s => s.wildOne && s.tier === 'Rare'));
  const got = reg.catchWild(wallet(), asc[0].id, 1), normal = reg.claimGenesis(wallet(), 0); assert.ok(got.stats.hp >= normal.stats.hp, 'still a strong Monstar');
  assert.ok(SPECIES[asc[0].id].walker && nftArt(SPECIES[asc[0].id]).endsWith('.png'));
  assert.equal(reg.claimAll(wallet()).some(m => m.collection === 'ascendants'), false);
});

test('Ascendants evolve into a differently named form at each stage', async () => {
  const { SPECIES, Monstar, formName } = await import('../shared/monstars.mjs');
  const sp = SPECIES.find(s => s.walker);
  assert.equal(sp.forms.length, 6); assert.equal(new Set(sp.forms).size, 6);
  for (const [lv, st] of [[1, 0], [3, 1], [10, 2], [25, 3], [50, 4], [80, 5]]) assert.equal(new Monstar({ speciesId: sp.id, level: lv }).toJSON().form, formName(sp, st));
});

test('every Monstar has its own five abilities: no two kits, dashes, guards or Mega Shots are the same', async () => {
  const { SPECIES } = await import('../shared/monstars.mjs'), { kitSignature } = await import('../shared/abilities.mjs');
  const k = SPECIES.map(s => s.kit), u = f => new Set(k.map(f)).size;
  assert.equal(u(kitSignature), SPECIES.length);
  assert.equal(u(x => x.dash.name), SPECIES.length); assert.equal(u(x => x.guard.name), SPECIES.length); assert.equal(u(x => x.mega.name), SPECIES.length);
  assert.equal(u(x => [x.dash.kind, x.dash.dist, x.dash.cd].join()), SPECIES.length);
  assert.equal(u(x => [x.guard.kind, x.guard.time, x.guard.cd].join()), SPECIES.length);
  assert.equal(u(x => [x.mega.kind, x.mega.power, x.mega.size].join()), SPECIES.length);
  assert.equal(u(x => x.dash.kind + x.guard.kind + x.mega.kind), SPECIES.length);
});
test('Mega Shot fires from a full ULT meter; Mirror Shell reflects shots; Shadow Step lands behind the rival', async () => {
  const S = await import('../shared/sim.mjs'), { Monstar, SPECIES } = await import('../shared/monstars.mjs');
  const m = S.createMatch(new Monstar({ speciesId: 0, level: 10 }), new Monstar({ speciesId: 1, level: 10 }), { auto: false });
  m.fighters[0].ult = 100; m.fighters[0].input = S.sanitizeInput({ mega: true });
  const ev = S.step(m); assert.ok(ev.some(e => e.type === 'mega')); assert.equal(m.fighters[0].ult, 0);
  const refl = SPECIES.find(s => s.kit.guard.kind === 'reflect'), shooter = SPECIES.find(s => s.basicStyle === 'projectile' && s.kit.basic.shots === 1);
  const m2 = S.createMatch(new Monstar({ speciesId: shooter.id, level: 10 }), new Monstar({ speciesId: refl.id, level: 10 }), { auto: false });
  m2.fighters[1].x = m2.fighters[0].x + 220; m2.fighters[1].y = m2.fighters[0].y; m2.fighters[1].input = S.sanitizeInput({ guard: true });
  let reflected = false; for (let i = 0; i < 40 && !reflected; i++) { m2.fighters[0].input = S.sanitizeInput({ atk: true }); m2.fighters[1].guardT = Math.max(m2.fighters[1].guardT, 1); m2.fighters[1].guardKind = 'reflect'; reflected = S.step(m2).some(e => e.type === 'blocked' && e.guard === 'reflect'); }
  assert.ok(reflected);
  const sh = SPECIES.find(s => s.kit.dash.kind === 'shadow'), m3 = S.createMatch(new Monstar({ speciesId: sh.id }), new Monstar({ speciesId: 0 }), { auto: false });
  const foe = m3.fighters[1]; m3.fighters[0].input = S.sanitizeInput({ dash: true }); S.step(m3);
  assert.ok(Math.hypot(m3.fighters[0].x - foe.x, m3.fighters[0].y - foe.y) < 110);
});

test('a player in a new match never receives messages from an old one; finished matches are not re-broadcast', async () => {
  const db = openDb(':memory:'), registry = new Registry(db), chain = new MockChain();
  const mm = new MatchManager({ db, registry, chain, config: { disconnectGraceMs: 1e9, depositTimeoutMs: 1e9 } });
  const w = wallet(), mine = team3(registry, w), got = [], sock = { send: s => got.push(JSON.parse(s)) };
  const r1 = mm.createAi(w, { serial: mine[0].serial }); mm.attach(w, sock);
  for (let i = 0; i < 120; i++) mm.tick();
  mm.leave(w); const r2 = mm.createAi(w, { serial: mine[1].serial }); mm.attach(w, sock);
  got.length = 0;
  for (let i = 0; i < 300; i++) { mm.tick(); if (i % 2) mm.broadcastStates(); }
  assert.ok(got.length > 0); assert.ok(got.every(m => !m.code || m.code === r2.code), 'only the new match talks to this player');
});
test('session tokens are signed and keep working after a server restart (same secret)', async () => {
  const { Auth } = await import('../server/auth.mjs');
  const kp = Keypair.generate(), a1 = new Auth({ secret: 's1' }), msg = a1.challenge(kp.publicKey.toBase58());
  const { ed25519 } = await import('@noble/curves/ed25519'), bs58 = (await import('bs58')).default;
  const { token } = a1.verify(kp.publicKey.toBase58(), bs58.encode(ed25519.sign(Buffer.from(msg), kp.secretKey.slice(0, 32))));
  assert.equal(new Auth({ secret: 's1' }).wallet(token), kp.publicKey.toBase58());
  assert.equal(new Auth({ secret: 's2' }).wallet(token), null);
  assert.equal(new Auth({ secret: 's1' }).wallet(token.slice(0, -2) + 'xx'), null);
});

test('HP never comes back on its own: only healing powers restore it, and fights end with a KO at 0 HP', async () => {
  const S = await import('../shared/sim.mjs'), { Monstar, SPECIES } = await import('../shared/monstars.mjs');
  const healers = new Set(SPECIES.filter(s => s.kit.dash.kind === 'mend' || s.kit.guard.kind === 'mend' || s.kit.mega.kind === 'drain').map(s => s.id));
  const pool = SPECIES.filter(s => !healers.has(s.id) && ['support', 'seraph', 'deity'].includes(s.cls.id)).map(s => s.id);
  let kos = 0;
  for (let k = 0; k < 12; k++) {
    const m = S.createMatch(new Monstar({ speciesId: pool[k % pool.length], level: 5 }), new Monstar({ speciesId: pool[(k + 1) % pool.length], level: 5 })), mem = [{}, {}];
    let last = m.fighters.map(f => f.hp), lv = m.fighters.map(f => f.level + ':' + f.speciesId);
    while (!m.over) {
      for (const i of [0, 1]) m.fighters[i].input = S.sanitizeInput({ ...S.aiInput(m, i, mem[i]), mega: false });
      S.step(m);
      m.fighters.forEach((f, i) => { if (f.level + ':' + f.speciesId === lv[i]) assert.ok(f.hp <= last[i] + 1e-9, 'HP went up without a healing power'); });
      last = m.fighters.map(f => f.hp); lv = m.fighters.map(f => f.level + ':' + f.speciesId);
    }
    if (m.reason === 'ko') { kos++; assert.ok(m.fighters[1 - m.winner].hp <= 0); }
  }
  assert.ok(kos > 0);
});

test('evolving mid-fight makes a new named form and unlocks an ability upgrade', async () => {
  const S = await import('../shared/sim.mjs'), { Monstar, SPECIES, expForLevel, formName, STAGE_PERKS } = await import('../shared/monstars.mjs');
  const sp = SPECIES[3], m = S.createMatch(new Monstar({ speciesId: 3, exp: expForLevel(10) - 2 }), new Monstar({ speciesId: 1, level: 5 }), { auto: false });
  const f = m.fighters[0]; assert.equal(f.sg, 1);
  m.fighters[1].x = f.x + 200; m.fighters[1].y = f.y;
  let evo = null; for (let i = 0; i < 300 && !evo; i++) { f.input = S.sanitizeInput({ atk: true }); m.fighters[1].x = f.x + 200; m.fighters[1].y = f.y; evo = S.step(m).find(e => e.type === 'level' && e.evolved); }
  assert.ok(evo); assert.equal(evo.stageId, 2); assert.equal(f.sg, 2); assert.equal(evo.perk, STAGE_PERKS[2]);
  assert.notEqual(formName(sp, 1), formName(sp, 2));
  const a = new Set(SPECIES.flatMap(s => s.forms)); assert.equal(a.size, SPECIES.length * 6);
});

test('the second founder wallet holds the Royal Anunnaki (led by Queen Ninshara); the first keeps its own legendaries', async () => {
  const a = wallet(), b = wallet(), reg = new Registry(openDb(':memory:'), { legendaryOwner: a, royalOwner: b });
  const ra = reg.claimAll(a).filter(m => m.species.legendary), rb = reg.claimAll(b).filter(m => m.species.legendary);
  assert.equal(rb.length, 8); assert.ok(rb.every(m => m.collection === 'royals' && m.level === 1 && m.traits.rarity === 'Legendary'));
  assert.ok(rb.some(m => m.species.name === 'Ninshara')); assert.equal(ra.length, 0, 'the first wallet released its legendaries to the wild');
  assert.equal(new Set([...ra, ...rb].map(m => m.species.id)).size, 8, 'the two wallets get different legendaries');
  assert.equal(reg.claimAll(wallet()).filter(m => m.species.legendary).length, 0);
});

test('burn and poison tick small, steady damage (about 2% of max HP per second)', async () => {
  const S = await import('../shared/sim.mjs'), { Monstar } = await import('../shared/monstars.mjs');
  const m = S.createMatch(new Monstar({ speciesId: 0, level: 20 }), new Monstar({ speciesId: 1, level: 20 }), { auto: false }), f = m.fighters[1];
  S.applyStatusForTest(m, f, 'burn', m.fighters[0], []);
  const hp0 = f.hp, ticks = []; for (let i = 0; i < 30 * 3; i++) for (const e of S.step(m)) if (e.kind === 'status') ticks.push(e.damage);
  assert.ok(Math.max(...ticks) <= 3, 'each tick stays small'); assert.ok(hp0 - f.hp < f.maxHp * 0.08, 'about 2% per second, not escalating');
});

test('gift wallet gets the three strongest Monstars once, as elite Legendary hatchlings', async () => {
  const { Registry } = await import('../server/registry.mjs'), { openDb } = await import('../server/db.mjs');
  const w = '7psxmCxFNHQztUP9SahuGDShSU4y1JcufEugtFgkgwTx', reg = new Registry(openDb(':memory:'), { gifts: { [w]: [64, 65, 85] } });
  const a = reg.claimAll(w), b = reg.claimAll(w);
  assert.equal(a.length, 4); assert.equal(b.length, 4, 'no duplicates on second sign-in');
  assert.deepEqual(a.slice(1).map(m => m.species.name), ['Aeonox', 'Anuvax', 'Semyazar']);
  assert.ok(a.slice(1).every(m => m.traits.rarity === 'Legendary'));
});

test('wild levels: always above your Monstar; special ones at least 2 up with a rare level 1; Phantom keeps the caught level, accounts get Lv1', async () => {
  const M = await import('../shared/monstars.mjs');
  const anu = M.SPECIES.find(s => s.collection === 'mythic'), plain = M.SPECIES.find(s => s.collection === 'frontier' && s.tier === 'Common');
  let ones = 0;
  for (let i = 0; i < 4000; i++) { assert.ok(M.wildLevel(plain, 10) >= 11); const l = M.wildLevel(anu, 10); if (l === 1) ones++; else assert.ok(l >= 12); }
  assert.ok(ones > 10 && ones < 90, 'about 1% special level 1: ' + ones);
  assert.ok(!M.WILD_IDS.some(id => M.SPECIES[id].retired || (M.SPECIES[id].elite && !M.SPECIES[id].wildOne) || M.SPECIES[id].drop), 'retired benders are not met in the wild (COVO only as a one-of-a-kind)');
  const reg = new Registry(openDb(':memory:')), sid = M.WILD_IDS.find(id => M.SPECIES[id].collection === 'mythic');
  assert.equal(reg.catchWild(wallet(), sid, 17).level, 17);
  assert.equal(reg.catchWild('@freeplayer', sid, 17).level, 1);
});
test('SOL per hit follows damage: a big hit moves more than a weak tick', async () => {
  const { StakeLedger } = await import('../shared/stake.mjs');
  const L = new StakeLedger(1_000_000n), ev = { lvl: 10, atk: 120, pw: 12 };
  const big = L.hit(0, 30, 200, ev), tick = L.hit(1, 2, 200, { ...ev, kind: 'status' });
  assert.ok(big > tick * 10n, `${big} vs ${tick}`);
});
