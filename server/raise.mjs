// Raise: the care state of each Monstar a player looks after (shared/raise.mjs has the rules). Care EXP goes on the Monstar itself,
// and raising points unlock its levels: a Monstar needs both EXP and raising for every level.
import * as R from '../shared/raise.mjs';
import { levelForExp } from '../shared/monstars.mjs';

export class Raise {
  constructor(db, registry) {
    this.db = db; this.registry = registry;
    db.exec('CREATE TABLE IF NOT EXISTS raise(serial INTEGER PRIMARY KEY, data TEXT NOT NULL)');
  }
  load(serial, now) { const r = this.db.prepare('SELECT data FROM raise WHERE serial=?').get(serial); return r ? JSON.parse(r.data) : R.fresh(now); }
  save(serial, s) { this.db.prepare('INSERT INTO raise(serial,data) VALUES(?,?) ON CONFLICT(serial) DO UPDATE SET data=excluded.data').run(serial, JSON.stringify(s)); }
  viewOf(m, s) { const diff = R.difficultyOf(m.species), careLv = m.cap ?? m.level;
    return R.view(s, m.level, m.serial, { diff, careLv, locked: levelForExp(m.exp) > m.level, value: R.valueOf(m.species, m.level, s, diff) }); }
  /** the raising summary of one Monstar (for the market and its NFT) */
  summary(m, now = Date.now()) { const s = R.tick(this.load(m.serial, now), now), v = this.viewOf(m, s); return { value: v.value, tamed: v.tamed, bond: v.bond, diff: v.diff, diffLabel: v.diffLabel, train: v.train, streak: v.streak }; }
  /** every Monstar the player owns, with its care meters brought up to now */
  list(wallet, now = Date.now()) {
    return this.registry.ownedBy(wallet).map(m => { const s = R.tick(this.load(m.serial, now), now); return { serial: m.serial, care: this.viewOf(m, s) }; });
  }
  act(wallet, serial, a, opts = {}, now = Date.now()) {
    let m = this.registry.get(Number(serial));
    if (!m || m.owner !== wallet) throw Error('That Monstar is not yours.');
    const diff = R.difficultyOf(m.species), s = this.load(m.serial, now), lv0 = m.level, r = R.act(s, a, { ...opts, level: m.level, serial: m.serial, now, diff });
    if (r.exp > 0) m = this.registry.setExp(m.serial, m.exp + r.exp);
    const u = R.unlock(s, m.cap ?? m.level, levelForExp(m.exp), diff);
    if (u.up) { m = this.registry.setCareLv(m.serial, u.lv); r.msg += ` Raising unlocked Lv${u.lv}!`; }
    this.save(m.serial, s);
    return { exp: r.exp, pts: r.pts, msg: r.msg, levelUp: m.level > lv0, care: this.viewOf(m, s), monstar: m.toJSON() };
  }
}
