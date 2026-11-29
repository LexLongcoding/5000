// Single Vercel serverless function handling every /api/<op> route.
import { makeService } from '../public/service.js';
import { makeRedisStore, redisConfigured } from '../lib/redis-store.js';
import { makeLocalStore } from '../public/local-store.js';

// Without Redis configured we fall back to memory (fine for local testing only:
// on Vercel, memory is wiped between requests, so multiplayer needs Redis).
let memoryService;
function openService() {
  if (redisConfigured()) {
    const store = makeRedisStore();
    return { svc: makeService(store), store, done: () => store.close() };
  }
  if (!memoryService) memoryService = makeService(makeLocalStore());
  return { svc: memoryService, done: () => {} };
}

export default async function handler(req, res) {
  const op = req.query.op;
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const { svc, store, done } = openService();
  res.setHeader('Cache-Control', 'no-store');
  try {
    let out;
    if (op === 'ping') {
      out = { ok: true, storage: svc.storage };
      if (store) {
        try {
          await store.ping();
        } catch (e) {
          out = { ok: true, storage: 'error', error: e.message };
        }
      }
    }
    else if (op === 'lobby') out = await svc.lobby();
    else if (op === 'game') out = await svc.get({ id: req.query.id });
    else if (op === 'board') out = await svc.board();
    else if (req.method !== 'POST') return res.status(405).json({ error: 'POST required' });
    else if (['create', 'join', 'addCpu', 'removePlayer', 'start', 'act', 'rematch', 'chat'].includes(op)) out = await svc[op](body);
    else return res.status(404).json({ error: 'Unknown route' });
    res.status(200).json(out);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message, stale: !!e.stale });
  } finally {
    done();
  }
}
