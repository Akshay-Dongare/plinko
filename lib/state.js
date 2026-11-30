import { kv, pipe } from './kv.js';

// Data version 3 started on 26 November 2026 (version 2: 25 November 2026). At the site owner's request, every save from before it becomes an empty game.
// The two sound settings stay. The rev goes up, so a device with an old copy gets a 409 and adopts the empty game instead of uploading the old one.
export const DATA_V = 3;

export function upgrade(rec) {
  if (rec && rec.v === DATA_V) return { rec, changed: false };
  const old = (rec && rec.state) || {}, state = { muted: !!old.muted };
  if (typeof old.music === 'boolean') state.music = old.music;
  return { rec: { rev: ((rec && rec.rev) || 0) + 1, state, updated: new Date().toISOString(), v: DATA_V }, changed: true };
}

async function fromRaw(uid, raw) {
  if (!raw) return null;
  const { rec, changed } = upgrade(JSON.parse(raw));
  if (changed) await kv('SET', 'state:' + uid, JSON.stringify(rec));
  return rec;
}

export const readState = async uid => fromRaw(uid, await kv('GET', 'state:' + uid));

// The save of an account and the answers to more commands, in one request to the database.
export async function readStateWith(uid, cmds) {
  const [raw, ...more] = await pipe([['GET', 'state:' + uid], ...cmds]);
  return [await fromRaw(uid, raw), ...more];
}

// Buy-in: the price of a good evening out, a whole amount in the account's currency.
// The same limits are in index.html (CURS).
export const STAKE = { USD: { min: 10, max: 5000 }, INR: { min: 200, max: 200000 } };

export function cleanStake(cur, amount) {
  const lim = Object.hasOwn(STAKE, cur) ? STAKE[cur] : null;
  const n = Math.round(Number(amount));
  if (!lim || !Number.isFinite(n) || n < lim.min || n > lim.max) return null;
  return { cur, buyin: n };
}

// True when the account has a cash-out or an open session. After that its currency cannot change,
// because amounts in two currencies cannot be added. Saves from before currencies are all in USD.
export async function hasHistory(uid) {
  const rec = await readState(uid);
  const st = (rec && rec.state) || {};
  return (Array.isArray(st.log) && st.log.length > 0) || Number(st.buyins) > 0;
}

export function cleanName(v) {
  return String(v || '').normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
}
