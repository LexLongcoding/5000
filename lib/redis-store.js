// Upstash Redis store, spoken over its REST API with plain fetch (no packages needed).
// Vercel's Upstash integration sets <PREFIX>_REST_API_URL / <PREFIX>_REST_API_TOKEN
// (KV_ by default; any prefix works), or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.

const CAS = `
local v = redis.call('GET', KEYS[2])
if (v or '0') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[4])
redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[4])
return 1`;

export function redisConfigured() {
  return !!(redisUrl() && redisToken());
}
// Works with any prefix the Vercel integration was given (KV_, STORAGE_, UPSTASH_REDIS_, …).
function findEnv(suffixes) {
  for (const sfx of suffixes) {
    if (process.env['KV' + sfx]) return process.env['KV' + sfx];
    const key = Object.keys(process.env).find((k) => k.endsWith(sfx) && !k.includes('READ_ONLY') && process.env[k]);
    if (key) return process.env[key];
  }
  return '';
}
const redisUrl = () => findEnv(['_REST_API_URL', '_REDIS_REST_URL', '_REST_URL']);
const redisToken = () => findEnv(['_REST_API_TOKEN', '_REDIS_REST_TOKEN', '_REST_TOKEN']);

export function makeRedisStore() {
  const url = redisUrl().replace(/\/$/, '');
  const token = redisToken();
  async function cmd(...args) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args.map(String)),
    });
    const j = await r.json();
    if (j.error) throw new Error('Storage error: ' + j.error);
    return j.result;
  }
  const parse = (s) => (s ? JSON.parse(s) : null);

  return {
    kind: 'redis',
    async getGame(id) {
      return parse(await cmd('GET', `g:${id}`));
    },
    async casGame(id, expected, state, ttl) {
      const res = await cmd('EVAL', CAS, 2, `g:${id}`, `gv:${id}`, expected, JSON.stringify(state), state.version, ttl);
      return Number(res) === 1;
    },
    async lobbyAdd(id) {
      await cmd('SADD', 'lobby', id);
    },
    async lobbyRemove(id) {
      await cmd('SREM', 'lobby', id);
    },
    async lobbyList() {
      return (await cmd('SMEMBERS', 'lobby')) || [];
    },
    async pushResult(r) {
      await cmd('LPUSH', 'results', JSON.stringify(r));
      await cmd('LTRIM', 'results', 0, 99);
    },
    async getResults(n) {
      return ((await cmd('LRANGE', 'results', 0, n - 1)) || []).map(parse);
    },
    async getStats(key) {
      return parse(await cmd('HGET', 'stats', key));
    },
    async putStats(key, v) {
      await cmd('HSET', 'stats', key, JSON.stringify(v));
    },
    async allStats() {
      const vals = (await cmd('HVALS', 'stats')) || [];
      return vals.map(parse);
    },
  };
}
