// Raise: real-time care meters, care EXP that levels up any owned Monstar (wild-caught too), a daily cap and streak, server-checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { openDb } from '../server/db.mjs';
import { Registry } from '../server/registry.mjs';
import { Raise } from '../server/raise.mjs';
import * as R from '../shared/raise.mjs';

const H = R.HOUR;
test('the meters drop in real time while the game is closed, slip-ups count, sleep restores energy', () => {
  const t0 = Date.UTC(2026, 0, 5, 12), s = R.fresh(t0);
  R.tick(s, t0 + 10 * H); assert.ok(s.food < 35 && s.joy < 45 && s.energy < 65); assert.ok(s.mess >= 2, 'messes appear');
  R.tick(s, t0 + 30 * H); assert.ok(s.slips >= 2, 'meters at 10 or below are slip-ups');
  const z = R.fresh(t0); z.energy = 20; z.asleep = true; R.tick(z, t0 + 6 * H); assert.ok(z.energy >= 95 && !z.asleep, 'wakes up rested');
  const far = R.fresh(t0); R.tick(far, t0 + 400 * 24 * H); assert.equal(far.food, 0); // capped catch-up, never negative
});

test('care gives EXP: more when well cared for; a daily cap; cooldowns; the favourite berry; the streak', () => {
  const t0 = Date.UTC(2026, 0, 5, 12), s = R.fresh(t0), fav = R.favOf(42), other = R.BERRIES.find(b => b.id !== fav).id;
  s.food = 40; const a = R.act(s, 'feed', { item: fav, serial: 42, level: 10, now: t0 }); assert.ok(a.exp > 0 && /LOVES/.test(a.msg) && /streak/.test(a.msg));
  assert.throws(() => R.act(s, 'feed', { item: other, serial: 42, level: 10, now: t0 + 1000 }), /Not yet/);
  s.tamed = true;
  const p = R.act(s, 'play', { score: 999, serial: 42, level: 10, now: t0 + 2000 }); assert.ok(p.exp > 0 && /20 orbs/.test(p.msg), 'scores are clamped');
  let t = t0 + 3000; for (let i = 0; i < 200; i++) { t += 200_000; try { R.act(s, i % 2 ? 'train' : 'play', { score: 40, serial: 42, level: 10, now: t }); } catch {} s.energy = 100; s.food = 100; }
  assert.equal(s.gained, R.dailyCap(10), 'never more than the daily cap');
  const day2 = t0 + 24 * H; const b = R.act(s, 'pet', { serial: 42, level: 10, now: day2 }); assert.ok(b.exp > 0 && s.streak === 2 && s.gained === b.exp);
  const good = R.fresh(t0), bad = R.fresh(t0); bad.slips = 5; bad.food = bad.joy = 30; assert.ok(R.quality(good) > R.quality(bad));
  const sl = R.fresh(t0); sl.energy = 30; R.act(sl, 'sleep', { now: t0 }); assert.throws(() => R.act(sl, 'play', { now: t0 + 5000 }), /asleep/);
});

test('the server: only your own Monstars, wild-caught ones too; care EXP levels them up', () => {
  const db = openDb(':memory:'), reg = new Registry(db), raise = new Raise(db, reg), w = Keypair.generate().publicKey.toBase58(), o = Keypair.generate().publicKey.toBase58();

  const m = reg.claimAll(w)[0], lv0 = m.level, exp0 = m.exp;
  assert.ok(raise.list(w).some(p => p.serial === m.serial));
  assert.throws(() => raise.act(o, m.serial, 'pet'), /not yours/);
  let t = Date.now(), total = 0; for (let i = 0; i < 40; i++) { t += 200_000; try { total += raise.act(w, m.serial, i % 2 ? 'play' : 'train', { score: 40 }, t).exp; } catch {} db.prepare("UPDATE raise SET data=json_set(data, '$.energy', 100, '$.food', 100, '$.tamed', json('true')) WHERE serial=?").run(m.serial); }
  const after = reg.get(m.serial); assert.equal(after.exp, exp0 + total); assert.ok(after.level > lv0, 'it levelled up from care');
});

test('taming: a wild-hearted Monstar will not train until its Bond is high enough; drills build their own ranks', () => {
  const t0 = Date.UTC(2026, 0, 5, 12), s = R.fresh(t0);
  assert.equal(R.mood(s), 'Wild'); assert.throws(() => R.act(s, 'train', { score: 30, now: t0 }), /wild/);
  const b = R.act(s, 'pet', { now: t0, rnd: () => 0 }); assert.equal(b.exp, 0); assert.match(b.msg, /backs away/);
  s.bond = R.TAME_AT - 1; const t = R.act(s, 'pet', { now: t0 + 10_000, rnd: () => 0.9, level: 10 }); assert.ok(s.tamed && /TAMED/.test(t.msg) && t.exp > 0);
  const r = R.act(s, 'train', { drill: 'speed', score: 40, now: t0 + 20_000, level: 10 }); assert.ok(r.exp > 0 && s.train.speed === 40 && R.rankOf(40) === 1 && /Speed rank 1/.test(r.msg));
  assert.equal(R.view(s, 10, 1).train.speed.rank, 1);
});
