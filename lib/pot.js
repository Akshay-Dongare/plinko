import crypto from 'node:crypto';
import { kv, pipe } from './kv.js';
import { STAKE } from './state.js';

// The shared pot. All amounts are in evenings out: an amount divided by the buy-in of the player.
// The README has the rules. The floor, the pace and the limits are first values: the site owner has not set them yet.
export const POT = {
  share: 0.01,   // the part of each bet that goes to the pot: one cent of each dollar
  floor: 1,      // the pot after a win
  pace: 200,     // the counted bets for one win, on average
  rate: 1,       // the most that counts for one account in one second
  window: 60,    // seconds: the longest time between two saves that counts
  day: 20,       // the most that counts for one account in one day (UTC)
  keep: 10       // the number of wins in the list that all players see
};

// The clock and the dice. A test puts its own in. The dice give 48 random bits as a number from 0 up to 1.
export const seam = { now: () => Date.now(), roll: () => crypto.randomBytes(6).readUIntBE(0, 6) / 2 ** 48 };

// The database keeps the pot as a whole number of billionths, so each addition is exact.
const NANO = 1e9;
const nano = v => Math.round(v * NANO);
const num = v => (Number.isFinite(+v) ? +v : 0);
const parse = s => { try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const parseAll = list => (Array.isArray(list) ? list : []).map(parse).filter(Boolean);

// All the bets in a save. Each session counts in its own buy-in, with the same reading of the values as load() in index.html.
export function evenings(state, cur) {
  if (!state || typeof state !== 'object') return 0;
  const min = (Object.hasOwn(STAKE, cur) ? STAKE[cur] : STAKE.USD).min;
  const part = (wag, unit) => {
    const w = +wag, u = +unit > 0 ? +unit : 100;
    return Number.isFinite(w) && w > 0 && Number.isFinite(u) && u >= min ? w / u : 0;
  };
  let sum = part(state.wagered, state.unit);
  for (const x of Array.isArray(state.log) ? state.log.slice(-500) : []) if (x && typeof x === 'object') sum += part(x.wag, x.unit);
  return Number.isFinite(sum) ? sum : 0;
}

// How much of the new bets of one account can count ("want"). "side" is the record that the server keeps with the save.
// Saves at the same time read the same "side", so its "used" is a hint only. The limit for the day is in potAfterSave.
export function account({ side, ev, now, epoch, barred }, cfg = POT) {
  const day = new Date(now).toISOString().slice(0, 10);
  const ok = Boolean(side) && typeof side === 'object' && [side.base, side.t, side.used].every(Number.isFinite);
  const used = ok && side.day === day ? side.used : 0;
  if (!ok || side.ep !== epoch || barred) return { side: { ep: epoch, base: ev, t: now, day, used }, want: 0 };
  const secs = Math.min(Math.max((now - side.t) / 1000, 0), cfg.window);
  const want = nano(Math.max(0, Math.min(ev - side.base, secs * cfg.rate, cfg.day - used))) / NANO;
  return { side: { ep: epoch, base: ev, t: now, day, used: nano(used + want) / NANO }, want };
}

// The chance that the counted bets of one save win the pot. Many small saves have the same chance as one large save.
export const chance = (counted, cfg = POT) => 1 - Math.exp(-counted / cfg.pace);

// The name that all players see: the first word only.
export const shortName = name => [...(String(name || '').trim().split(/\s+/)[0] || '')].slice(0, 12).join('');

// The switch and the barred emails are in one key that only the site owner writes. "on" is the time of the last switch to on.
export function potCfg(raw) {
  const c = parse(raw) || {};
  return { on: Number.isSafeInteger(c.on) && c.on > 0 ? c.on : 0, bar: Array.isArray(c.bar) ? c.bar.filter(x => typeof x === 'string') : [] };
}
const readCfg = async () => potCfg(await kv('GET', 'pot:cfg'));
const writeCfg = c => kv('SET', 'pot:cfg', JSON.stringify(c));

export async function potSwitch(on, cfg = POT) {
  const c = await readCfg();
  if (on && !c.on) {
    await kv('SET', 'pot:amt', nano(cfg.floor), 'NX');
    await writeCfg({ ...c, on: seam.now() });
  } else if (!on && c.on) await writeCfg({ ...c, on: 0 });
  return { on: Boolean(on) };
}

export async function potBar(email, barred) {
  const e = String(email || '').trim().toLowerCase(), c = await readCfg();
  const bar = c.bar.filter(x => x !== e);
  if (barred && e) bar.push(e);
  await writeCfg({ ...c, bar });
  return { bar };
}

// What a visitor sees. With the id of an account, also the wins that wait for the browser of that account.
export async function potView(uid, cfg = POT) {
  const [rawCfg, amt, wins, own] = await pipe([['GET', 'pot:cfg'], ['GET', 'pot:amt'], ['HVALS', 'pot:wins'], ...(uid ? [['HVALS', 'potwin:' + uid]] : [])]);
  const out = { on: potCfg(rawCfg).on > 0 };
  if (out.on) {
    const list = parseAll(wins).filter(w => Number.isInteger(w.seq)).sort((a, b) => b.seq - a.seq).slice(0, cfg.keep);
    Object.assign(out, { amt: num(amt) / NANO, seq: list.length ? list[0].seq : 0, wins: list.map(w => ({ seq: w.seq, ev: num(w.ev), t: String(w.t || ''), name: String(w.name || '') })) });
  }
  if (uid) out.mine = parseAll(own).filter(w => Number.isInteger(w.id)).sort((a, b) => a.id - b.id).map(w => ({ id: w.id, ev: num(w.ev), t: String(w.t || '') }));
  return out;
}

// What the site owner sees: the view of a visitor, and the barred emails.
export const potStatus = async (cfg = POT) => ({ ...(await potView(null, cfg)), bar: (await readCfg()).bar });

// The browser names the wins that it added to the balance. The same save holds that balance, so a win is not added two times.
export async function potAck(uid, ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).filter(n => Number.isInteger(n) && n > 0))].slice(0, 20);
  if (list.length) await kv('HDEL', 'potwin:' + uid, ...list);
  return list.length;
}

// After a save is stored: remove the wins that the browser has, add the bets to the pot, and draw the win.
// "want" and "day" come from account(). Returns the part of the answer that is about the pot, or null.
export async function potAfterSave(user, want, day, ack, cfg = POT) {
  await potAck(user.id, ack);
  const w = nano(want);
  if (!(w > 0)) return null;
  // The limit for one day. The database adds to the counter in one step, so saves at the same time cannot pass the limit.
  // The key has the email, not the id, so a deleted account that signs up again has the same counter.
  const cents = n => Math.round(n * cfg.share), key = `potday:${user.email}:${day}`;
  let [total, amt] = await pipe([['INCRBY', key, w], ['INCRBY', 'pot:amt', cents(w)]]);
  if (total === w) await kv('EXPIRE', key, 2 * 86400);
  const n = Math.max(0, w - Math.max(0, total - nano(cfg.day)));
  if (n < w) amt = await kv('INCRBY', 'pot:amt', cents(n) - cents(w));   // take back the part that is above the limit
  if (!n) return null;
  if (!(seam.roll() < chance(n / NANO, cfg))) return { amt: amt / NANO };
  // GETSET takes the pot and puts the floor in its place in one step, so two wins at the same time cannot take the same pot.
  const [prev, seq] = await pipe([['GETSET', 'pot:amt', nano(cfg.floor)], ['INCR', 'pot:seq']]);
  const ev = num(prev) / NANO, t = new Date(seam.now()).toISOString();
  await pipe([
    ['HSET', 'potwin:' + user.id, seq, JSON.stringify({ id: seq, ev, t })],
    ['HSET', 'pot:wins', seq, JSON.stringify({ seq, ev, t, name: shortName(user.name), uid: user.id })],
    ['HDEL', 'pot:wins', seq - cfg.keep]
  ]);
  return { amt: nano(cfg.floor) / NANO, won: { id: seq, ev } };
}

// A deleted account: its wins that wait go, and its name goes from the list that all players see.
export async function potForget(uid) {
  const own = parseAll(await kv('HVALS', 'pot:wins')).filter(w => w.uid === uid);
  await pipe([['DEL', 'potwin:' + uid], ...own.map(w => ['HSET', 'pot:wins', w.seq, JSON.stringify({ ...w, name: '', uid: '' })])]);
}
