// In-memory Redis for the dev server and the tests. It has only the commands that lib/kv.js sends,
// and it answers in the format of the Upstash REST API. Data is lost when the process stops.
export const KV = 'http://kv.dev.invalid';
export const db = new Map(), exp = new Map();

const alive = k => { if (exp.has(k) && exp.get(k) < Date.now()) { db.delete(k); exp.delete(k); } return db.has(k); };
const set = k => new Set(alive(k) ? JSON.parse(db.get(k)) : []);
const hash = k => new Map(alive(k) ? JSON.parse(db.get(k)) : []);
const putHash = (k, h) => { if (h.size) db.set(k, JSON.stringify([...h])); else { db.delete(k); exp.delete(k); } };
const INT = /^-?\d+$/;
// Redis refuses to add to a value that is not a whole number. The same error is here, so a test finds it.
function add(k, by) {
  const cur = alive(k) ? db.get(k) : '0';
  if (!INT.test(cur) || !INT.test(by)) throw new Error('ERR value is not an integer or out of range');
  const v = Number(cur) + Number(by);
  db.set(k, String(v));
  return v;
}

export function run(c) {
  const [cmd, ...a] = c.map(String);
  switch (cmd.toUpperCase()) {
    case 'GET': return alive(a[0]) ? db.get(a[0]) : null;
    case 'SET': {
      const [k, v, ...o] = a, O = o.map(x => x.toUpperCase());
      if (O.includes('NX') && alive(k)) return null;
      db.set(k, v);
      const i = O.indexOf('EX');
      if (i >= 0) exp.set(k, Date.now() + Number(o[i + 1]) * 1000); else if (!O.includes('KEEPTTL')) exp.delete(k);
      return 'OK';
    }
    case 'GETSET': { const old = alive(a[0]) ? db.get(a[0]) : null; db.set(a[0], a[1]); exp.delete(a[0]); return old; }
    case 'DEL': { let n = 0; for (const k of a) if (alive(k)) { db.delete(k); exp.delete(k); n++; } return n; }
    case 'INCR': return add(a[0], '1');
    case 'INCRBY': return add(a[0], a[1]);
    case 'EXPIRE': { if (!alive(a[0])) return 0; exp.set(a[0], Date.now() + Number(a[1]) * 1000); return 1; }
    case 'SADD': { const s = set(a[0]); let n = 0; for (const m of a.slice(1)) if (!s.has(m)) { s.add(m); n++; } db.set(a[0], JSON.stringify([...s])); return n; }
    case 'SREM': { const s = set(a[0]); let n = 0; for (const m of a.slice(1)) if (s.delete(m)) n++; db.set(a[0], JSON.stringify([...s])); return n; }
    case 'SMEMBERS': return [...set(a[0])];
    case 'SCARD': return set(a[0]).size;
    case 'HSET': { const h = hash(a[0]); let n = 0; for (let i = 1; i + 1 < a.length; i += 2) { if (!h.has(a[i])) n++; h.set(a[i], a[i + 1]); } putHash(a[0], h); return n; }
    case 'HDEL': { const h = hash(a[0]); let n = 0; for (const f of a.slice(1)) if (h.delete(f)) n++; putHash(a[0], h); return n; }
    // Redis gives the values of a hash in no fixed order. They come back newest first here, so code that needs an order must sort.
    case 'HVALS': return [...hash(a[0]).values()].reverse();
    default: throw new Error('dev database: unsupported command ' + cmd);
  }
}

const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });

// Answers one request that lib/kv.js sends: one command, or a list of commands to "/pipeline".
export function kvFetch(url, init) {
  const body = JSON.parse(init.body);
  if (String(url).endsWith('/pipeline')) return json(body.map(c => { try { return { result: run(c) }; } catch (e) { return { error: e.message }; } }));
  try { return json({ result: run(body) }); } catch (e) { return json({ error: e.message }, 400); }
}
