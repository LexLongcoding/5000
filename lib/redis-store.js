// Upstash Redis store, spoken over its REST API with plain fetch (no packages needed).
// Vercel's Upstash integration sets KV_REST_API_URL / KV_REST_API_TOKEN
// (or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).

const CAS = `
local v = redis.call('GET', KEYS[2])
if (v or '0') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[4])
redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[4])
return 1`;

export function redisConfigured() {
  return !!(redisUrl() && redisToken());
}
const redisUrl = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const redisToken = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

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
