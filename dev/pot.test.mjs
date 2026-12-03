// Tests for the shared pot. Run them with:  node --test dev/pot.test.mjs
// They use the in-memory database of the dev server. They do not use the network and they need no secrets.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { KV, db, exp, kvFetch } from './db.mjs';

// The API files read the environment when they load, so it is set before the imports below.
Object.assign(process.env, { KV_REST_API_URL: KV, KV_REST_API_TOKEN: 'dev', RESEND_API_KEY: 'dev', ADMIN_EMAILS: 'owner@example.com' });
let down = null;   // a test sets this to a function that gets each database command. If it gives true, the request fails.
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (down && (Array.isArray(body[0]) ? body : [body]).some(down)) return new Response(JSON.stringify({ error: 'the database is down' }), { status: 500 });
  return kvFetch(url, init);
};

const { kv } = await import('../lib/kv.js');
const P = await import('../lib/pot.js');
const stateApi = (await import('../api/state.js')).default;
const potApi = (await import('../api/pot.js')).default;
const adminApi = (await import('../api/admin.js')).default;
const authApi = (await import('../api/auth.js')).default;

const realRoll = P.seam.roll, realNow = P.seam.now;
const NANO = 1e9, T0 = Date.UTC(2026, 10, 29, 12, 0, 0), DAY0 = '2026-11-29', NO_WIN = 0.999999;
// A fixed set of amounts for the tests of the library. The tests of the routes use the amounts of the game (P.POT).
const C = { share: 0.01, floor: 1, aim: 3.5, least: 200, fresh: 600, rate: 1, window: 60, day: 20, keep: 3 };   // a test has little play, so its pace is 200
let T = T0;

beforeEach(() => { db.clear(); exp.clear(); down = null; T = T0; P.seam.now = () => T; P.seam.roll = () => NO_WIN; });

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const raw = k => db.get('plinko:' + k) ?? null;
const iso = t => new Date(t).toISOString();
const G = v => String(Math.round(v * NANO));                 // an amount as the database keeps it
const dayBefore = n => iso(T0 - n * 86400e3).slice(0, 10);

async function player(id, name = 'Ann Lee', email = id + '@example.com') {
  await kv('SET', 'user:' + id, JSON.stringify({ id, email, name, cur: 'USD', buyin: 100, created: iso(T0) }));
  await kv('SET', 'sess:sid-' + id, id);
  await kv('SET', 'email:' + email, id);
  await kv('SADD', 'users', id);
  return { id, email, name, cur: 'USD', sid: 'sid-' + id };
}
// Calls a route the way Vercel does, with a small request and response.
function call(handler, { method = 'GET', sid, body, query = {} } = {}) {
  return new Promise(resolve => {
    const headers = {};
    const res = { statusCode: 200, setHeader(k, v) { headers[k.toLowerCase()] = v; }, end(s) { resolve({ status: res.statusCode, headers, body: s ? JSON.parse(s) : null }); } };
    handler({ method, headers: sid ? { cookie: 'sid=' + sid } : {}, body, query, url: '/' }, res);
  });
}
const game = wagered => ({ balance: 50, buyins: 1, unit: 100, wagered, log: [] });
const put = (p, rev, wagered, more = {}) => call(stateApi, { method: 'PUT', sid: p.sid, body: { state: game(wagered), rev, ...more } });
const mine = async p => (await call(potApi, { sid: p.sid, query: { me: '1' } })).body.mine;

// ---------- the bets of a save, in evenings out

test('evenings: the open session counts in its buy-in', () => {
  near(P.evenings({ wagered: 250, unit: 100 }, 'USD'), 2.5);
});

test('evenings: each cash-out counts in its own buy-in', () => {
  near(P.evenings({ wagered: 10, unit: 100, log: [{ wag: 100, unit: 50 }, { wag: 3000, unit: 2000 }] }, 'USD'), 0.1 + 2 + 1.5);
});

test('evenings: a cash-out with no buy-in counts with 100, as the game reads it', () => {
  near(P.evenings({ log: [{ wag: 250 }] }, 'USD'), 2.5);
  near(P.evenings({ wagered: 250 }, 'USD'), 2.5);
});

test('evenings: values that are not correct count as zero', () => {
  const bad = [null, undefined, 7, 'x', [], {}, { log: 'x' }, { wagered: -5, unit: 100 }, { wagered: NaN, unit: 100 }, { wagered: 'abc', unit: 100 },
    { wagered: Infinity, unit: 100 }, { wagered: 5, unit: Infinity },
    { log: [null, 3, 'x', { wag: -1, unit: 100 }, { wag: Infinity, unit: 100 }, { wag: '1e999', unit: 100 }] },
    { log: Array(11).fill({ wag: 1.7e308, unit: 10 }) }];   // the sum is too large for a number
  for (const s of bad) assert.equal(P.evenings(s, 'USD'), 0, JSON.stringify(s));
});

test('evenings: a buy-in below the limit of the currency does not count', () => {
  assert.equal(P.evenings({ wagered: 100, unit: 9 }, 'USD'), 0);       // $10 is the smallest buy-in
  near(P.evenings({ wagered: 100, unit: 10 }, 'USD'), 10);
  assert.equal(P.evenings({ wagered: 100, unit: 199 }, 'INR'), 0);     // 200 rupees is the smallest buy-in
  near(P.evenings({ wagered: 100, unit: 200 }, 'INR'), 0.5);
  near(P.evenings({ wagered: 100, unit: 50 }, ''), 2);                  // an account with no currency is in USD
  near(P.evenings({ wagered: 100, unit: 50 }, 'toString'), 2);
});

test('evenings: only the last 500 cash-outs count, as in the game', () => {
  near(P.evenings({ log: Array.from({ length: 510 }, () => ({ wag: 100, unit: 100 })) }, 'USD'), 500);
});

// ---------- how much of the new bets of one account can count

const acct = (o, cfg = C) => P.account({ epoch: 7, now: T0, barred: false, ...o }, cfg);
const rec = (o = {}) => ({ ep: 7, base: 10, t: T0, day: DAY0, used: 0, ...o });

test('account: the first save of an account counts nothing', () => {
  assert.deepEqual(acct({ side: undefined, ev: 12.5 }), { side: { ep: 7, base: 12.5, t: T0, day: DAY0, used: 0 }, want: 0 });
});

test('account: new bets count when they are below the limits', () => {
  const r = acct({ side: rec({ used: 1 }), ev: 10.5, now: T0 + 4000 });
  near(r.want, 0.5);
  assert.deepEqual(r.side, { ep: 7, base: 10.5, t: T0 + 4000, day: DAY0, used: 1.5 });
});

test('account: each second lets a fixed amount count, and the remainder does not count later', () => {
  const r = acct({ side: rec(), ev: 20, now: T0 + 4000 });               // 10 evenings in 4 seconds, at 1 for each second
  near(r.want, 4);
  assert.equal(r.side.base, 20);
  near(acct({ side: r.side, ev: 20, now: T0 + 8000 }).want, 0);
  near(acct({ side: rec(), ev: 20, now: T0 + 4000 }, { ...C, rate: 0.5 }).want, 2);
});

test('account: a long time between two saves counts as the window only', () => {
  near(acct({ side: rec(), ev: 1010, now: T0 + 3600e3 }, { ...C, day: 1e6 }).want, 60);
  near(acct({ side: rec(), ev: 1010, now: T0 + 3600e3 }, { ...C, day: 1e6, window: 30 }).want, 30);
});

test('account: the limit for one day, and a new day starts from zero', () => {
  const a = acct({ side: rec({ used: 19.8 }), ev: 15, now: T0 + 30e3 });
  near(a.want, 0.2);
  near(a.side.used, 20);
  const b = acct({ side: a.side, ev: 20, now: T0 + 60e3 });
  assert.equal(b.want, 0);
  near(b.side.used, 20);
  const c = acct({ side: b.side, ev: 25, now: T0 + 13 * 3600e3 });       // 01:00 UTC on the next day
  assert.equal(c.side.day, '2026-11-30');
  near(c.want, 5);
  near(c.side.used, 5);
});

test('account: lower evenings give a new start, and the amount of the day stays', () => {
  assert.deepEqual(acct({ side: rec({ base: 50, used: 7 }), ev: 3, now: T0 + 4000 }), { side: { ep: 7, base: 3, t: T0 + 4000, day: DAY0, used: 7 }, want: 0 });
});

test('account: a pot that was off and on again counts nothing on the first save', () => {
  assert.deepEqual(acct({ side: rec({ ep: 6, used: 7 }), ev: 15, now: T0 + 4000 }), { side: { ep: 7, base: 15, t: T0 + 4000, day: DAY0, used: 7 }, want: 0 });
});

test('account: a barred account counts nothing, and the start point moves', () => {
  assert.deepEqual(acct({ side: rec({ used: 2 }), ev: 15, now: T0 + 4000, barred: true }), { side: { ep: 7, base: 15, t: T0 + 4000, day: DAY0, used: 2 }, want: 0 });
});

test('account: a clock that goes back counts nothing', () => {
  assert.equal(acct({ side: rec(), ev: 15, now: T0 - 5000 }).want, 0);
});

test('account: a record that is not correct gives a new start', () => {
  for (const side of [null, 5, 'x', {}, rec({ base: 'x' }), rec({ t: NaN }), rec({ used: Infinity }), rec({ used: undefined })]) {
    const r = acct({ side, ev: 15, now: T0 + 4000 });
    assert.deepEqual(r, { side: { ep: 7, base: 15, t: T0 + 4000, day: DAY0, used: 0 }, want: 0 }, JSON.stringify(side));
  }
});

// ---------- the draw

test('chance: in proportion to the bet, and the same for one save or for many', () => {
  assert.equal(P.chance(0, 200), 0);
  near(P.chance(200, 200), 1 - 1 / Math.E, 1e-12);
  near(P.chance(0.01, 200), 0.01 / 200, 1e-8);                            // a small bet: the bet divided by the pace
  near(1 - (1 - P.chance(3, 200)) * (1 - P.chance(5, 200)), P.chance(8, 200), 1e-12);
  near(P.chance(100, 100), 1 - 1 / Math.E, 1e-12);
});

// ---------- the pace: the counted bets that one win needs, on average

test('paceFrom: with no play, the pace is the least', () => {
  assert.equal(P.paceFrom([], T0, { aim: 3.5, least: 10 }), 10);
  assert.equal(P.paceFrom([null, 'x', undefined, null, null, null, null, null], T0, { aim: 3.5, least: 10 }), 10);
});

test('paceFrom: steady play gives the same pace at each time of the day', () => {
  const cfg = { aim: 3.5, least: 10 }, midnight = Date.UTC(2026, 10, 29), week = Array(7).fill(G(20));   // 20 evenings each day
  near(P.paceFrom([G(0), ...week], midnight, cfg), 70);                    // 3.5 days of this play
  near(P.paceFrom([G(10), ...week], midnight + 12 * 3600e3, cfg), 70);     // at noon, half of today is in
  near(P.paceFrom([G(15), ...week], midnight + 18 * 3600e3, cfg), 70);
});

test('paceFrom: the aim and the least', () => {
  const days = [G(0), ...Array(7).fill(G(20))], midnight = Date.UTC(2026, 10, 29);
  near(P.paceFrom(days, midnight, { aim: 7, least: 10 }), 140);            // one win each week needs two times the bets
  near(P.paceFrom(days, midnight, { aim: 1, least: 10 }), 20);
  assert.equal(P.paceFrom(days, midnight, { aim: 1, least: 50 }), 50);
  near(P.paceFrom([G(1)], midnight, { aim: 3.5, least: 0.1 }), 0.5);       // 1 evening in the 7 days
});

test('the amounts of the game: one player at the day limit each day does not make the pot slower', () => {
  const days = [G(0), ...Array(7).fill(G(P.POT.day))], midnight = Date.UTC(2026, 10, 29);
  assert.equal(P.paceFrom(days, midnight), P.POT.least);                   // the pace stays at the least: the README has why
});

test('roll: the real dice give numbers from 0 up to 1', () => {
  const v = Array.from({ length: 2000 }, realRoll);
  assert.ok(v.every(x => x >= 0 && x < 1));
  assert.ok(Math.min(...v) < 0.05 && Math.max(...v) > 0.95);
  assert.ok(new Set(v).size > 1990);
  assert.ok(Math.abs(realNow() - Date.now()) < 1000);
});

test('play: the win comes at the stated odds', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  let s = 12345;   // mulberry32, a fixed sequence, so that this test gives the same result each time
  P.seam.roll = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const N = 20000, p = 1 - Math.exp(-20 / 200), big = { ...C, day: 1e6 };   // no limit for the day in this test
  let wins = 0;
  for (let i = 0; i < N; i++) if ((await P.potAfterSave(u, 20, DAY0, undefined, big)).won) wins++;
  assert.ok(Math.abs(wins / N - p) < 4 * Math.sqrt(p * (1 - p) / N), `${wins} wins in ${N} draws, the odds are ${p}`);
});

// ---------- what the other players see of a win: the amount and the time, no name

test('play: a win keeps no name, and no answer sends a name or the id of an account', async () => {
  await P.potSwitch(true, C);
  P.seam.roll = () => 0;
  await P.potAfterSave(await player('u1', 'Ann Lee'), 1, DAY0, undefined, C);
  assert.ok(!raw('pot:wins').includes('Ann'));                                       // the database keeps no name
  await kv('HSET', 'pot:wins', 2, JSON.stringify({ seq: 2, ev: 1, t: '', name: 'Old', uid: 'u9' }));   // a record from before this change
  for (const v of [await P.potView(null, C), await P.potView('u1', C), await P.potStatus(C)]) {
    assert.deepEqual(v.wins.map(w => Object.keys(w)), [['seq', 'ev', 't'], ['seq', 'ev', 't']]);
    assert.ok(!/Ann|Old|u9|u1/.test(JSON.stringify(v.wins)), JSON.stringify(v.wins));
  }
  assert.equal('own' in await P.potView(null, C), false);                           // the public answer has no wins of an account
});

// ---------- the switch and the barred list

test('potCfg: a value that is not correct is the pot off', () => {
  for (const v of [null, '', '{bad', '7', '[]', '{"on":"yes"}', '{"on":-1}', '{"on":1.5}']) assert.deepEqual(P.potCfg(v), { on: 0, bar: [] }, String(v));
  assert.deepEqual(P.potCfg('{"on":12,"bar":["a@example.com",5,null]}'), { on: 12, bar: ['a@example.com'] });
});

test('switch: on makes the pot with the floor, and a second on changes nothing', async () => {
  assert.deepEqual(await P.potView(null, C), { on: false });
  assert.deepEqual(await P.potSwitch(true, C), { on: true });
  assert.equal(raw('pot:amt'), '1000000000');
  const first = raw('pot:cfg');
  T += 5000;
  assert.deepEqual(await P.potSwitch(true, C), { on: true });
  assert.equal(raw('pot:cfg'), first);
  assert.deepEqual(await P.potView(null, C), { on: true, amt: 1, seq: 0, wins: [], floor: 1, day: 20 });   // the card of the pot shows the floor and the day limit
});

test('switch: off keeps the amount, and on again starts a new count', async () => {
  await P.potSwitch(true, C);
  await kv('INCRBY', 'pot:amt', 5 * NANO);
  await P.potBar('ann@example.com', true);
  const ep = P.potCfg(raw('pot:cfg')).on;
  assert.equal(ep, T0);
  assert.deepEqual(await P.potSwitch(false, C), { on: false });
  assert.deepEqual(await P.potView(null, C), { on: false });
  assert.deepEqual(await P.potSwitch(false, C), { on: false });
  T += 1000;
  await P.potSwitch(true, C);
  assert.deepEqual(P.potCfg(raw('pot:cfg')), { on: T0 + 1000, bar: ['ann@example.com'] });
  near((await P.potView(null, C)).amt, 6);
});

test('bar: the owner bars an email and lifts the bar', async () => {
  await P.potSwitch(true, C);
  assert.deepEqual(await P.potBar('Ann@Example.com ', true), { bar: ['ann@example.com'] });
  await P.potBar('ann@example.com', true);
  assert.deepEqual(await P.potBar('bob@example.com', true), { bar: ['ann@example.com', 'bob@example.com'] });
  assert.deepEqual(await P.potBar('ann@example.com', false), { bar: ['bob@example.com'] });
  assert.deepEqual(await P.potBar('', true), { bar: ['bob@example.com'] });
  assert.equal(P.potCfg(raw('pot:cfg')).on, T0);
});

// ---------- the pot

test('play: a save with no win adds one cent of each dollar', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  const out = await P.potAfterSave(u, 2.5, DAY0, undefined, C);
  assert.deepEqual(out, { amt: 1.025 });
  assert.equal(raw('pot:amt'), '1025000000');
  assert.deepEqual(await P.potAfterSave(u, 2.5, DAY0, undefined, { ...C, share: 0.1 }), { amt: 1.275 });
});

test('play: a save with no counted bets cannot win and sends no command', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  P.seam.roll = () => 0;
  let n = 0;
  down = () => { n++; return false; };
  for (const c of [0, -1, NaN, undefined]) assert.equal(await P.potAfterSave(u, c, DAY0, undefined, C), null);
  assert.equal(n, 0);
  assert.equal(raw('pot:amt'), '1000000000');
});

test('play: a win takes the whole pot, and the pot starts again from the floor', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1', 'Ann Lee');
  await kv('INCRBY', 'pot:amt', 3 * NANO);                                // the bets of other players
  P.seam.roll = () => 0;
  T += 9000;
  assert.deepEqual(await P.potAfterSave(u, 2, DAY0, undefined, C), { amt: 1, won: { id: 1, ev: 4.02 } });
  assert.equal(raw('pot:amt'), '1000000000');
  assert.deepEqual(await P.potView('u1', C), { on: true, amt: 1, seq: 1, wins: [{ seq: 1, ev: 4.02, t: iso(T0 + 9000) }], floor: 1, day: 20, own: [1], mine: [{ id: 1, ev: 4.02, t: iso(T0 + 9000) }] });
  assert.ok(!JSON.stringify(await P.potView(null, C)).includes('u1'));   // the public answer does not have the id of the account
  assert.deepEqual([(await P.potView('u2', C)).own, (await P.potView('u2', C)).mine], [[], []]);
});

test('play: a roll that is equal to the chance does not win', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  P.seam.roll = () => P.chance(2, 200);
  assert.equal((await P.potAfterSave(u, 2, DAY0, undefined, C)).won, undefined);
  P.seam.roll = () => P.chance(2, 200) - 1e-12;
  assert.equal((await P.potAfterSave(u, 2, DAY0, undefined, C)).won.id, 1);
});

test('play: the list keeps the last wins, newest first', async () => {
  await P.potSwitch(true, C);
  P.seam.roll = () => 0;
  for (let i = 0; i < 5; i++) { T += 60e3; await P.potAfterSave(await player('u' + i), 1, DAY0, undefined, C); }
  const v = await P.potView(null, C);
  assert.deepEqual(v.wins.map(w => [w.seq, w.t]), [[5, iso(T0 + 300e3)], [4, iso(T0 + 240e3)], [3, iso(T0 + 180e3)]]);
  assert.equal(v.seq, 5);
  assert.equal(JSON.parse(raw('pot:wins')).length, 3);                    // the database keeps 3 too
  assert.deepEqual([(await P.potView('u4', C)).own, (await P.potView('u1', C)).own], [[5], []]);   // a win that left the list is not in own
  await kv('HSET', 'pot:wins', 1, JSON.stringify({ seq: 1, ev: 1, t: '', uid: 'u0' }));
  assert.deepEqual((await P.potView(null, C)).wins.map(w => w.seq), [5, 4, 3]);   // one more in the database: the answer has 3
  assert.deepEqual((await P.potView('u0', C)).own, []);                    // and own comes from those 3 only
});

test('day limit: the database counts the day, and a new day starts from zero', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  assert.deepEqual(await P.potAfterSave(u, 15, DAY0, undefined, C), { amt: 1.15 });
  assert.deepEqual(await P.potAfterSave(u, 15, DAY0, undefined, C), { amt: 1.2 });   // the limit is 20, so only 5 more count
  assert.equal(await P.potAfterSave(u, 15, DAY0, undefined, C), null);
  assert.equal(raw('pot:amt'), '1200000000');
  assert.deepEqual(await P.potAfterSave(u, 15, '2026-11-30', undefined, C), { amt: 1.35 });
  const gone = exp.get(`plinko:potday:u1@example.com:${DAY0}`) - Date.now();        // the counter of a day goes away after 2 days
  assert.ok(gone > 86400e3 && gone <= 2 * 86400e3, String(gone));
});

test('day limit: the chance is for the counted part only', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  await P.potAfterSave(u, 15, DAY0, undefined, C);
  P.seam.roll = () => (P.chance(5, 200) + P.chance(15, 200)) / 2;
  assert.deepEqual(await P.potAfterSave(u, 15, DAY0, undefined, C), { amt: 1.2 });  // 5 count: this roll does not win
  assert.equal((await P.potAfterSave(await player('u2', 'Bob'), 15, DAY0, undefined, C)).won.id, 1);   // 15 count: the same roll wins
});

test('day limit: saves at the same time cannot pass it', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  const out = await Promise.all(Array.from({ length: 10 }, () => P.potAfterSave(u, 5, DAY0, undefined, C)));
  assert.equal(raw('pot:amt'), '1200000000');                                         // 20 evenings counted, not 50
  assert.equal(out.filter(Boolean).length, 4);
});

test('day limit: a new account with the same email has the same counter', async () => {
  await P.potSwitch(true, C);
  assert.deepEqual(await P.potAfterSave(await player('u1', 'Ann', 'ann@example.com'), 20, DAY0, undefined, C), { amt: 1.2 });
  assert.equal(await P.potAfterSave(await player('u9', 'Ann', 'ann@example.com'), 20, DAY0, undefined, C), null);
});

test('pace: the counted bets of each save go to the count of the day', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  await P.potAfterSave(u, 2.5, DAY0, undefined, C);
  await P.potAfterSave(await player('u2', 'Bob'), 1.5, DAY0, undefined, C);
  assert.equal(raw('pot:bets:' + DAY0), '4000000000');
  const gone = exp.get(`plinko:pot:bets:${DAY0}`) - Date.now();                    // the count of a day goes away after 9 days
  assert.ok(gone > 8 * 86400e3 && gone <= 9 * 86400e3, String(gone));
  await P.potAfterSave(u, 30, DAY0, undefined, C);                                 // the limit for one account is 20: 17.5 more count
  assert.equal(raw('pot:bets:' + DAY0), '21500000000');
});

test('pace: the server works out the pace from the last 7 days and keeps it for 10 minutes', async () => {
  const cfg = { ...C, least: 10 };
  await P.potSwitch(true, cfg);
  for (let d = 1; d <= 7; d++) await kv('SET', 'pot:bets:' + dayBefore(d), G(20));
  await kv('SET', 'pot:bets:' + dayBefore(8), G(5000));                            // 8 days ago: too old to count
  await P.potAfterSave(await player('u1'), 10, DAY0, undefined, cfg);              // at 12:00 UTC: 150 evenings in 7.5 days
  assert.deepEqual(JSON.parse(raw('pot:pace')), { k: 70, t: T0 });
  await kv('INCRBY', 'pot:bets:' + DAY0, G(750));                                  // much more play
  T += 599e3;
  await P.potAfterSave(await player('u2', 'Bob'), 1, DAY0, undefined, cfg);
  assert.deepEqual(JSON.parse(raw('pot:pace')), { k: 70, t: T0 });                 // the 10 minutes are not over: the same pace
  T += 2e3;
  await P.potAfterSave(await player('u3', 'Cy'), 1, DAY0, undefined, cfg);
  const p = JSON.parse(raw('pot:pace'));
  assert.equal(p.t, T0 + 601e3);
  near(p.k, 3.5 * (140 + 10 + 750 + 1 + 1) / (7 + (12 * 3600 + 601) / 86400), 1e-6);
});

test('pace: the draw uses the pace', async () => {
  const cfg = { ...C, least: 10 };
  P.seam.roll = () => (P.chance(5, 10) + P.chance(5, 70)) / 2;                     // this roll wins at a pace of 10 and not at 70
  await P.potSwitch(true, cfg);
  for (let d = 1; d <= 7; d++) await kv('SET', 'pot:bets:' + dayBefore(d), G(20));
  await kv('SET', 'pot:bets:' + DAY0, G(5));                                       // with the save below: 150 in 7.5 days, a pace of 70
  assert.deepEqual(await P.potAfterSave(await player('u1'), 5, DAY0, undefined, cfg), { amt: 1.05 });
  db.clear(); exp.clear();
  await P.potSwitch(true, cfg);                                                    // a new game with no play: the pace is the least, 10
  assert.equal((await P.potAfterSave(await player('u1'), 5, DAY0, undefined, cfg)).won.id, 1);
});

test('pace: a record that is not correct is worked out again', async () => {
  const cfg = { ...C, least: 10 };
  await P.potSwitch(true, cfg);
  const u = await player('u1');
  for (const bad of ['{bad', '7', `{"k":0,"t":${T0}}`, `{"k":"50","t":${T0}}`, `{"k":-5,"t":${T0}}`, '{"k":50}', JSON.stringify({ k: 50, t: T0 + 3600e3 }), JSON.stringify({ k: 50, t: T0 - 601e3 })]) {
    await kv('SET', 'pot:pace', bad);
    await P.potAfterSave(u, 0.1, DAY0, undefined, cfg);
    assert.deepEqual(JSON.parse(raw('pot:pace')), { k: 10, t: T0 }, bad);
  }
  await kv('SET', 'pot:pace', JSON.stringify({ k: 50, t: T0 - 599e3 }));           // a correct record of less than 10 minutes ago stays
  await P.potAfterSave(u, 0.1, DAY0, undefined, cfg);
  assert.deepEqual(JSON.parse(raw('pot:pace')), { k: 50, t: T0 - 599e3 });
  assert.equal((await P.potStatus(cfg)).pace, 50);                                 // the site owner sees the pace
});

test('play: no evening out is made or lost', async () => {
  const big = { ...C, day: 1e6 };
  await P.potSwitch(true, big);
  const us = [await player('u1', 'Ann'), await player('u2', 'Bob'), await player('u3', 'Cy')];
  let s = 99;   // mulberry32 again: the amounts and the rolls are the same each time
  const rnd = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  P.seam.roll = rnd;
  let cents = 0, won = 0, wins = 0;
  for (let round = 0; round < 300; round++) {
    const wants = us.map(() => Math.round(rnd() * 20000) / 1000);                      // 0 to 20 evenings
    const out = await Promise.all(us.map((u, i) => P.potAfterSave(u, wants[i], DAY0, undefined, big)));   // three saves at the same time
    for (let i = 0; i < 3; i++) {
      cents += Math.round(Math.round(wants[i] * NANO) * big.share);
      if (out[i] && out[i].won) { wins++; won += Math.round(out[i].won.ev * NANO); }
    }
  }
  assert.ok(wins > 20, `${wins} wins`);
  assert.equal(won + Number(raw('pot:amt')), (wins + 1) * NANO + cents);              // the wins and the pot are the floors and the cents
});

test('ack: removes only the wins that the browser names', async () => {
  await P.potSwitch(true, C);
  const u = await player('u1');
  P.seam.roll = () => 0;
  await P.potAfterSave(u, 1, DAY0, undefined, C);
  await P.potAfterSave(u, 1, DAY0, undefined, C);
  assert.deepEqual((await P.potView('u1', C)).mine.map(w => w.id), [1, 2]);
  assert.equal(await P.potAck('u1', [1, 'x', '2', -3, 2.5, null]), 1);
  assert.deepEqual((await P.potView('u1', C)).mine.map(w => w.id), [2]);
  let n = 0;
  down = () => { n++; return false; };
  for (const v of [undefined, null, 'x', 2, [], ['2'], {}]) assert.equal(await P.potAck('u1', v), 0);
  assert.equal(n, 0);
  down = null;
  await P.potAck('u1', [2]);
  assert.deepEqual((await P.potView('u1', C)).mine, []);
});

test('forget: a deleted account leaves no pending win and no trace in the list', async () => {
  await P.potSwitch(true, C);
  const a = await player('u1', 'Ann Lee'), b = await player('u2', 'Bob');
  P.seam.roll = () => 0;
  await P.potAfterSave(a, 1, DAY0, undefined, C);
  await P.potAfterSave(b, 1, DAY0, undefined, C);
  await P.potAfterSave(a, 1, DAY0, undefined, C);
  await kv('HSET', 'pot:wins', 1, JSON.stringify({ seq: 1, ev: 1.01, t: iso(T0), name: 'Ann', uid: 'u1' }));   // a record from before: it had a name
  await P.potForget('u1');
  assert.equal(raw('potwin:u1'), null);
  const v = await P.potView('u2', C);
  assert.deepEqual([v.wins.map(w => w.seq), v.own, v.mine.map(w => w.id)], [[3, 2, 1], [2], [2]]);
  assert.ok(v.wins.every(w => w.ev > 1 && w.t), JSON.stringify(v.wins));   // the list keeps the amount and the time of each win
  assert.ok(!/u1|Ann/.test(String(raw('pot:wins'))), raw('pot:wins'));
});

// ---------- the save route

test('save: with the pot off, the save is the same as before', async () => {
  const p = await player('u1');
  const r = await put(p, 0, 100);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { rev: 1 });
  assert.deepEqual(Object.keys(JSON.parse(raw('state:u1'))).sort(), ['rev', 'state', 'updated', 'v']);
  assert.deepEqual([...db.keys()].filter(k => k.includes('pot')), []);
});

test('save: with the pot on, new bets add to the pot', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  assert.deepEqual((await put(p, 0, 100)).body, { rev: 1 });               // the first save is the start point
  near(JSON.parse(raw('state:u1')).pot.base, 1);
  T += 4000;
  const r = await put(p, 1, 150);                                          // 0.5 evenings of new bets in 4 seconds
  assert.equal(r.status, 200);
  assert.equal(r.body.rev, 2);
  near(r.body.pot.amt, P.POT.floor + 0.5 * P.POT.share);
  assert.equal(r.body.pot.won, undefined);
  const side = JSON.parse(raw('state:u1')).pot;
  assert.deepEqual([side.ep, side.t, side.day], [T0, T0 + 4000, DAY0]);
  near(side.base, 1.5);
  near(side.used, 0.5);
  assert.equal(raw('pot:bets:' + DAY0), '500000000');
  assert.deepEqual(JSON.parse(raw('pot:pace')), { k: P.POT.least, t: T0 + 4000 });
  T += 4000;
  assert.deepEqual((await put(p, 2, 150)).body, { rev: 3 });               // no new bets: the answer has no pot
});

test('save: the pot counts the cash-outs in the save, not only the open session', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  await put(p, 0, 100);
  T += 4000;
  const state = { balance: 0, buyins: 0, unit: 0, wagered: 0, log: [{ wag: 130, unit: 100 }] };   // 0.3 more, then the cash-out
  const r = await call(stateApi, { method: 'PUT', sid: p.sid, body: { state, rev: 1 } });
  near(r.body.pot.amt, P.POT.floor + 0.3 * P.POT.share);
});

test('save: a win shows in the answer, waits for the browser, and goes away on the ack', async () => {
  await P.potSwitch(true);
  const p = await player('u1', 'Ann Lee');
  await put(p, 0, 100);
  T += 4000;
  P.seam.roll = () => 0;
  let r = await put(p, 1, 150);
  near(r.body.pot.won.ev, P.POT.floor + 0.5 * P.POT.share);
  assert.equal(r.body.pot.won.id, 1);
  near(r.body.pot.amt, P.POT.floor);
  P.seam.roll = () => NO_WIN;
  assert.deepEqual((await mine(p)).map(w => w.id), [1]);
  T += 4000;
  await put(p, 2, 150);                                                    // a save with no ack: the win waits
  assert.deepEqual((await mine(p)).map(w => w.id), [1]);
  T += 4000;
  r = await put(p, 3, 150, { potAck: [1] });
  assert.deepEqual(r.body, { rev: 4 });
  assert.deepEqual(await mine(p), []);
});

test('save: a save that the server refuses does not change the pot or the pending win', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  await put(p, 0, 100);
  T += 4000;
  P.seam.roll = () => 0;
  await put(p, 1, 150);
  const amt = raw('pot:amt');
  T += 4000;
  const r = await put(p, 1, 900, { potAck: [1] });                         // an old turn number
  assert.equal(r.status, 409);
  assert.deepEqual([r.body.rev, r.body.state.wagered], [2, 150]);
  assert.equal(raw('pot:amt'), amt);
  assert.deepEqual((await mine(p)).map(w => w.id), [1]);
});

test('save: the ack works when the pot is off', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  await put(p, 0, 100);
  T += 4000;
  P.seam.roll = () => 0;
  await put(p, 1, 150);
  await P.potSwitch(false);
  assert.deepEqual((await call(potApi, { sid: p.sid, query: { me: '1' } })).body, { on: false, mine: [{ id: 1, ev: P.POT.floor + 0.5 * P.POT.share, t: iso(T) }] });
  assert.deepEqual((await put(p, 2, 150, { potAck: [1] })).body, { rev: 3 });
  assert.deepEqual(await mine(p), []);
  assert.equal(JSON.parse(raw('state:u1')).pot, undefined);               // with the pot off, the save keeps no pot record
});

test('save: the browser cannot write the record of the pot', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  await put(p, 0, 100);
  T += 4000;
  const fake = { ep: T0, base: 0, t: 0, day: DAY0, used: 0 };                         // with this record, 1 evening counts
  const r = await call(stateApi, { method: 'PUT', sid: p.sid, body: { state: { ...game(100), pot: fake }, rev: 1, pot: fake, side: fake } });
  assert.deepEqual(r.body, { rev: 2 });                                                // the save has no new bets, so nothing counts
  const side = JSON.parse(raw('state:u1')).pot;
  assert.deepEqual([side.base, side.t], [1, T]);
  assert.equal(raw('pot:amt'), String(Math.round(P.POT.floor * NANO)));
});

test('save: saves at the same time cannot pass the limit for one day', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  await put(p, 0, 100);
  T += P.POT.window * 1000;
  const per = P.POT.window * P.POT.rate, n = Math.ceil(P.POT.day / per) + 3;         // one save can count "per" evenings at most
  const out = await Promise.all(Array.from({ length: n }, () => put(p, 1, 100 + 100 * per)));
  assert.ok(out.filter(r => r.status === 200).length > 1, 'the saves did not run at the same time');
  near(Number(raw('pot:amt')) / NANO, P.POT.floor + Math.min(P.POT.day, n * per) * P.POT.share);
});

test('save: a barred account adds nothing, also after the bar is lifted', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  await put(p, 0, 100);
  await P.potBar(p.email, true);
  T += 4000;
  P.seam.roll = () => 0;
  assert.deepEqual((await put(p, 1, 150)).body, { rev: 2 });
  assert.equal(raw('pot:amt'), String(Math.round(P.POT.floor * NANO)));
  await P.potBar(p.email, false);
  T += 4000;
  assert.deepEqual((await put(p, 2, 150)).body, { rev: 3 });               // the bets from the barred time do not count
  T += 4000;
  assert.equal((await put(p, 3, 160)).body.pot.won.id, 1);                 // new bets count again
});

test('save: an error in the pot does not stop the save', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  await put(p, 0, 100);
  T += 4000;
  down = c => c[0] === 'INCRBY';
  const r = await put(p, 1, 150);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { rev: 2 });
  assert.equal(JSON.parse(raw('state:u1')).state.wagered, 150);
  down = c => c[0] === 'HDEL';
  assert.deepEqual((await put(p, 2, 150, { potAck: [1] })).body, { rev: 3 });
});

test('save: the sign-in check, the size limit and the turn number are the same as before', async () => {
  await P.potSwitch(true);
  const p = await player('u1');
  assert.equal((await call(stateApi, { method: 'PUT', body: { state: game(1), rev: 0 } })).status, 401);
  assert.equal((await call(stateApi, { method: 'PUT', sid: p.sid, body: { rev: 0 } })).status, 400);
  assert.equal((await call(stateApi, { method: 'PUT', sid: p.sid, body: { state: { x: 'a'.repeat(300000) }, rev: 0 } })).status, 413);
  assert.equal((await call(stateApi, { method: 'DELETE', sid: p.sid })).status, 405);
  await put(p, 0, 100);
  const r = await call(stateApi, { sid: p.sid });
  assert.deepEqual([r.status, r.body.rev, r.body.state.wagered, Object.keys(r.body).sort()], [200, 1, 100, ['rev', 'state']]);
});

// ---------- the pot route

test('pot route: all visitors can read the pot, and the answer is cached for a short time', async () => {
  let r = await call(potApi);
  assert.deepEqual([r.status, r.body], [200, { on: false }]);
  await P.potSwitch(true);
  await P.potBar('ann@example.com', true);
  r = await call(potApi);
  assert.deepEqual(r.body, { on: true, amt: P.POT.floor, seq: 0, wins: [], floor: P.POT.floor, day: P.POT.day });
  assert.match(r.headers['cache-control'], /^public, s-maxage=\d+$/);
});

test('pot route: the wins of an account need a sign-in, and that answer is not cached', async () => {
  let r = await call(potApi, { query: { me: '1' } });
  assert.deepEqual([r.status, r.headers['cache-control']], [401, 'no-store']);
  const p = await player('u1');
  r = await call(potApi, { sid: p.sid, query: { me: '1' } });
  assert.deepEqual([r.status, r.body, r.headers['cache-control']], [200, { on: false, mine: [] }, 'no-store']);
  await P.potSwitch(true);
  P.seam.roll = () => 0;
  await P.potAfterSave(p, 1, DAY0);
  r = await call(potApi, { sid: p.sid, query: { me: '1' } });
  assert.deepEqual([r.body.own, r.body.mine.map(w => w.id)], [[1], [1]]);   // the wins of the account in the list, and the wins that wait
  r = await call(potApi);
  assert.deepEqual([r.body.seq, 'own' in r.body, 'mine' in r.body], [1, false, false]);
});

test('pot route: only GET, and an error is not cached', async () => {
  let r = await call(potApi, { method: 'POST', body: {} });
  assert.deepEqual([r.status, r.headers['cache-control']], [405, 'no-store']);
  down = () => true;
  r = await call(potApi);
  assert.deepEqual([r.status, r.headers['cache-control']], [500, 'no-store']);
});

// ---------- the owner route

test('owner route: only the owner can change the pot', async () => {
  const p = await player('u1'), o = await player('own', 'Owner', 'owner@example.com');
  for (const body of [{ pot: 'on' }, { bar: p.email, on: true }]) assert.equal((await call(adminApi, { method: 'POST', sid: p.sid, body })).status, 403);
  assert.equal((await call(adminApi, { method: 'POST', body: { pot: 'on' } })).status, 401);
  assert.deepEqual([...db.keys()].filter(k => k.includes('pot')), []);

  let r = await call(adminApi, { method: 'POST', sid: o.sid, body: { pot: 'on' } });
  assert.deepEqual([r.status, r.body], [200, { pot: { on: true, amt: P.POT.floor, seq: 0, wins: [], floor: P.POT.floor, day: P.POT.day, bar: [], pace: P.POT.least } }]);
  r = await call(adminApi, { method: 'POST', sid: o.sid, body: { bar: 'U1@example.com', on: true } });
  assert.deepEqual(r.body.pot.bar, ['u1@example.com']);
  r = await call(adminApi, { method: 'POST', sid: o.sid, body: { bar: 'nobody@example.com', on: true } });
  assert.deepEqual([r.status, r.body], [404, { error: 'No account has this email.' }]);
  assert.equal((await call(adminApi, { method: 'POST', sid: o.sid, body: { x: 1 } })).status, 400);

  r = await call(adminApi, { sid: o.sid });
  assert.equal(r.body.pot.on, true);
  assert.deepEqual(r.body.pot.bar, ['u1@example.com']);
  assert.deepEqual(r.body.players.map(x => [x.email, x.potBar]).sort(), [['owner@example.com', false], ['u1@example.com', true]]);

  r = await call(adminApi, { method: 'POST', sid: o.sid, body: { bar: p.email, on: false } });
  assert.deepEqual(r.body.pot.bar, []);
  r = await call(adminApi, { method: 'POST', sid: o.sid, body: { pot: 'off' } });
  assert.deepEqual(r.body, { pot: { on: false, bar: [] } });
});

test('owner route: the bar comes off the email of a deleted account', async () => {
  const p = await player('u1'), o = await player('own', 'Owner', 'owner@example.com');
  const bar = r => [r.status, r.body.pot ? r.body.pot.bar : r.body];   // the barred emails, or the error
  let r = await call(adminApi, { method: 'POST', sid: o.sid, body: { bar: p.email } });   // with no "on", the body bars the email
  assert.deepEqual(bar(r), [200, ['u1@example.com']]);
  r = await call(authApi, { method: 'POST', sid: p.sid, query: { op: 'delete-account' }, body: {} });
  assert.deepEqual([r.status, raw('email:u1@example.com')], [200, null]);
  r = await call(adminApi, { sid: o.sid });   // the bar stays on the email, and no account has it
  assert.deepEqual([r.body.pot.bar, r.body.players.map(x => x.email)], [['u1@example.com'], ['owner@example.com']]);
  r = await call(adminApi, { method: 'POST', sid: o.sid, body: { bar: ' U1@Example.com ', on: false } });
  assert.deepEqual(bar(r), [200, []]);
  r = await call(adminApi, { method: 'POST', sid: o.sid, body: { bar: 'u1@example.com', on: false } });   // again, from a page that is behind
  assert.deepEqual(bar(r), [200, []]);
});

// ---------- the account route

test('delete account: the pending wins and the account in the list go', async () => {
  await P.potSwitch(true);
  const a = await player('u1', 'Ann Lee'), b = await player('u2', 'Bob');
  P.seam.roll = () => 0;
  await P.potAfterSave(a, 1, DAY0);
  await P.potAfterSave(b, 1, DAY0);
  const r = await call(authApi, { method: 'POST', sid: a.sid, query: { op: 'delete-account' }, body: {} });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  assert.equal(raw('potwin:u1'), null);
  assert.equal(raw('user:u1'), null);
  assert.deepEqual([(await P.potView()).wins.map(w => w.seq), (await P.potView('u2')).own], [[2, 1], [2]]);
  assert.ok(!String(raw('pot:wins')).includes('u1'));
});

test('delete account: an error in the pot does not stop the delete', async () => {
  const a = await player('u1');
  down = c => c[0] === 'HVALS';
  const r = await call(authApi, { method: 'POST', sid: a.sid, query: { op: 'delete-account' }, body: {} });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  assert.equal(raw('user:u1'), null);
});
