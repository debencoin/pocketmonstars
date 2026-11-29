// Raise: the care state of each Monstar a player looks after (shared/raise.mjs has the rules). Care EXP goes on the Monstar itself.
import * as R from '../shared/raise.mjs';

export class Raise {
  constructor(db, registry) {
    this.db = db; this.registry = registry;
    db.exec('CREATE TABLE IF NOT EXISTS raise(serial INTEGER PRIMARY KEY, data TEXT NOT NULL)');
  }
  load(serial, now) { const r = this.db.prepare('SELECT data FROM raise WHERE serial=?').get(serial); return r ? JSON.parse(r.data) : R.fresh(now); }
  save(serial, s) { this.db.prepare('INSERT INTO raise(serial,data) VALUES(?,?) ON CONFLICT(serial) DO UPDATE SET data=excluded.data').run(serial, JSON.stringify(s)); }
  /** every Monstar the player owns, with its care meters brought up to now */
  list(wallet, now = Date.now()) {
    return this.registry.ownedBy(wallet).map(m => { const s = R.tick(this.load(m.serial, now), now); return { serial: m.serial, care: R.view(s, m.level, m.serial) }; });
  }
  act(wallet, serial, a, opts = {}, now = Date.now()) {
    const m = this.registry.get(Number(serial));
    if (!m || m.owner !== wallet) throw Error('That Monstar is not yours.');
    const s = this.load(m.serial, now), r = R.act(s, a, { ...opts, level: m.level, serial: m.serial, now });
    this.save(m.serial, s);
    const after = r.exp > 0 ? this.registry.setExp(m.serial, m.exp + r.exp) : m;
    return { exp: r.exp, msg: r.msg, levelUp: after.level > m.level, care: R.view(s, after.level, m.serial), monstar: after.toJSON() };
  }
}
