import { kvReady } from '../lib/kv.js';
import { send, currentUser } from '../lib/http.js';
import { potView } from '../lib/pot.js';

// The answer for a visitor is the same for all visitors, so the CDN keeps it for some seconds.
const CACHE = 'public, s-maxage=5';

// GET /api/pot        the pot and the last wins. No sign-in.
// GET /api/pot?me=1   the same, and the wins of this account that wait for its browser. Sign-in necessary.
export default async function handler(req, res) {
  if (!kvReady()) return send(res, 503, { error: 'The pot is not available at this time.' });
  try {
    if (req.method !== 'GET') return send(res, 405, { error: 'Use GET.' });
    const me = (req.query && req.query.me) || new URL(req.url, 'http://x').searchParams.get('me');
    if (!me) return send(res, 200, await potView(), [], CACHE);
    const user = await currentUser(req);
    if (!user) return send(res, 401, { error: 'Sign in first.' });
    return send(res, 200, await potView(user.id));
  } catch (e) {
    console.error('pot', e);
    return send(res, 500, { error: 'The server had an error. Do the step again.' });
  }
}
