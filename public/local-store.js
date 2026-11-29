// In-memory store (optionally saved to localStorage). Used for local testing
// and for "this device only" play when no server is available.
export function makeLocalStore(storageKey = null) {
  let db = { games: {}, lobby: [], results: [], stats: {} };
  const ls = (() => {
    try {
      return storageKey && typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  })();
  if (ls) {
    try {
      db = { ...db, ...JSON.parse(ls.getItem(storageKey) || '{}') };
    } catch {}
  }
  const save = () => {
    if (!ls) return;
    try {
      // keep only recent games to stay small
      const ids = Object.keys(db.games);
      if (ids.length > 5) ids.slice(0, ids.length - 5).forEach((id) => delete db.games[id]);
      ls.setItem(storageKey, JSON.stringify(db));
    } catch {}
  };
  const copy = (o) => (o == null ? null : JSON.parse(JSON.stringify(o)));

  return {
    kind: ls ? 'device' : 'memory',
    async getGame(id) {
      return copy(db.games[id]);
    },
    async casGame(id, expected, state) {
      const cur = db.games[id];
      if ((cur ? cur.version : 0) !== expected) return false;
      db.games[id] = copy(state);
      save();
      return true;
    },
    async lobbyAdd(id) {
      if (!db.lobby.includes(id)) db.lobby.push(id);
      save();
    },
    async lobbyRemove(id) {
      db.lobby = db.lobby.filter((x) => x !== id);
      save();
    },
    async lobbyList() {
      return [...db.lobby];
    },
    async pushResult(r) {
      db.results.unshift(r);
      db.results = db.results.slice(0, 100);
      save();
    },
    async getResults(n) {
      return copy(db.results.slice(0, n));
    },
    async getStats(key) {
      return copy(db.stats[key]);
    },
    async putStats(key, v) {
      db.stats[key] = copy(v);
      save();
    },
    async allStats() {
      return copy(Object.values(db.stats));
    },
  };
}
