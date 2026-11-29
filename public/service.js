// Game service: lobby, actions, scoreboard. Shared by the Vercel API and the
// "this device only" offline mode. Works against any store with the interface below.
import * as E from './engine.js';

const GAME_TTL = 60 * 60 * 24 * 3; // games expire after 3 days
const LOBBY_MAX_AGE = 1000 * 60 * 60 * 3;
const CPU_NAMES = ['Robo Rita', 'Dicey Dan', 'Lucky Lou', 'Max Bot', 'Penny Pip', 'Captain Cube'];

const cleanName = (n) => String(n || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Player';
const err = (m) => Object.assign(new Error(m), { status: 400 });
const newId = () => Math.random().toString(36).slice(2, 7).toUpperCase();

export function makeService(store) {
  async function load(id) {
    const g = await store.getGame(String(id || '').toUpperCase());
    if (!g) throw err('Game not found (it may have expired)');
    return g;
  }

  // read-modify-write with optimistic locking on version
  async function update(id, fn) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const g = await load(id);
      const base = g.version;
      const next = await fn(JSON.parse(JSON.stringify(g)));
      if (!next) return g;
      if (next.version <= base) next.version = base + 1;
      if (await store.casGame(next.id, base, next, GAME_TTL)) return { prev: g, next };
    }
    throw err('Busy — please try again');
  }

  async function record(g) {
    const winner = g.players[g.winner];
    await store.pushResult({
      id: g.id, at: Date.now(), rounds: g.round,
      winner: winner.name,
      players: g.players.map((p) => ({ name: p.name, score: p.score, cpu: p.cpu })),
    });
    for (const p of g.players) {
      const key = p.name.toLowerCase();
      const old = (await store.getStats(key)) || { name: p.name, cpu: p.cpu, games: 0, wins: 0, ...E.newStats() };
      const st = p.stats;
      old.name = p.name;
      old.games++;
      if (p === winner) old.wins++;
      for (const k of ['turns', 'rolls', 'busts', 'banks', 'bankPoints', 'hotDice', 'offers', 'takeovers', 'takeoverBusts', 'setbacks', 'tiesDealt', 'tiesTaken', 'strikes', 'struck']) {
        old[k] = (old[k] || 0) + (st[k] || 0);
      }
      old.bestTurn = Math.max(old.bestTurn || 0, st.bestTurn || 0);
      for (let n = 1; n <= 5; n++) {
        old.push[n][0] += st.push[n][0];
        old.push[n][1] += st.push[n][1];
        old.stopWith[n] += st.stopWith[n];
      }
      old.riskRoll = old.riskRoll || [[0, 0], [0, 0], [0, 0], [0, 0]];
      old.stopAt = old.stopAt || [0, 0, 0, 0];
      const rr = st.riskRoll || [];
      const sa = st.stopAt || [];
      for (let k = 0; k < 4; k++) {
        old.riskRoll[k][0] += (rr[k] || [0, 0])[0];
        old.riskRoll[k][1] += (rr[k] || [0, 0])[1];
        old.stopAt[k] += sa[k] || 0;
      }
      await store.putStats(key, old);
    }
    await store.lobbyRemove(g.id);
  }

  return {
    storage: store.kind,

    async lobby() {
      const ids = await store.lobbyList();
      const out = [];
      for (const id of ids) {
        const g = await store.getGame(id);
        if (!g || g.status !== 'lobby' || Date.now() - g.createdAt > LOBBY_MAX_AGE) {
          await store.lobbyRemove(id);
          continue;
        }
        out.push({ id: g.id, host: g.players.find((p) => p.id === g.hostId)?.name || g.players[0]?.name, players: g.players.map((p) => p.name), createdAt: g.createdAt, rules: E.rulesLabel(g.options) });
      }
      return out.sort((a, b) => b.createdAt - a.createdAt);
    },

    async create({ player, cpus = 0, rule50 = false, variant = 'classic', dice = 5, open = true }) {
      if (!player?.id) throw err('Missing player');
      let id;
      for (let i = 0; i < 10; i++) {
        id = newId();
        if (!(await store.getGame(id))) break;
      }
      let g = E.newGame(id, { id: player.id, name: cleanName(player.name) }, { rule50, variant, dice });
      for (let i = 0; i < Math.min(5, cpus); i++) g.players.push(E.newPlayer('cpu' + i, CPU_NAMES[i], true));
      g.open = open;
      if (!(await store.casGame(id, 0, g, GAME_TTL))) throw err('Could not create game');
      if (open) await store.lobbyAdd(id);
      return g;
    },

    async join({ id, player }) {
      const { next } = await update(id, (g) => {
        if (g.players.some((p) => p.id === player.id)) return null;
        if (g.status !== 'lobby') throw err('That game already started');
        if (g.players.length >= E.MAX_PLAYERS) throw err('That game is full (6 players)');
        let name = cleanName(player.name);
        if (g.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) name = (name + ' 2').slice(0, 16);
        g.players.push(E.newPlayer(player.id, name));
        return g;
      });
      return next || (await load(id));
    },

    async addCpu({ id, player }) {
      const { next } = await update(id, (g) => {
        if (g.hostId !== player.id) throw err('Only the host can add players');
        if (g.status !== 'lobby') throw err('Game already started');
        if (g.players.length >= E.MAX_PLAYERS) throw err('Table is full');
        const used = new Set(g.players.map((p) => p.name));
        const name = CPU_NAMES.find((n) => !used.has(n)) || 'Bot';
        g.players.push(E.newPlayer('cpu' + Date.now().toString(36), name, true));
        return g;
      });
      return next;
    },

    async removePlayer({ id, player, target }) {
      const { next } = await update(id, (g) => {
        if (g.status !== 'lobby') throw err('Game already started');
        const self = target === player.id;
        if (!self && g.hostId !== player.id) throw err('Only the host can remove players');
        if (target === g.hostId) {
          g.status = 'cancelled';
          return g;
        }
        g.players = g.players.filter((p) => p.id !== target);
        return g;
      });
      if (next.status === 'cancelled') await store.lobbyRemove(next.id);
      return next;
    },

    async start({ id, player }) {
      const { next } = await update(id, (g) => {
        if (g.hostId !== player.id) throw err('Only the host can start');
        if (g.status !== 'lobby') return null;
        if (g.players.length < 2) throw err('Add a CPU player or wait for someone to join');
        return E.startGame(g);
      });
      await store.lobbyRemove(id);
      return next || (await load(id));
    },

    async get({ id }) {
      return load(id);
    },

    async act({ id, player, action, version }) {
      const { prev, next } = await update(id, (g) => {
        if (version !== undefined && (g.sv || 0) !== version) throw Object.assign(err('Game moved on — refreshing'), { stale: true });
        const next = E.applyAction(g, player?.id, action);
        next.sv = (g.sv || 0) + 1;
        return next;
      });
      if (prev.status === 'playing' && next.status === 'finished') await record(next);
      return next;
    },

    // New game with the same people; the winner of the last game goes first.
    async rematch({ id, player }) {
      const old = await load(id);
      if (old.nextId) return load(old.nextId);
      if (old.status !== 'finished') throw err('Game is not over yet');
      const order = old.players.slice(old.winner).concat(old.players.slice(0, old.winner));
      const me = old.players.find((p) => p.id === player.id) || { id: player.id, name: player.name };
      const g = await this.create({ player: me, ...old.options, open: old.open });
      g.players = order.map((p) => E.newPlayer(p.id, p.name, p.cpu));
      g.version++;
      await store.casGame(g.id, g.version - 1, g, GAME_TTL);
      const res = await update(id, (o) => (o.nextId ? null : Object.assign(o, { nextId: g.id })));
      const winnerId = res.next ? res.next.nextId : res.nextId;
      if (winnerId !== g.id) await store.lobbyRemove(g.id);
      return load(winnerId);
    },

    // Table chat lives on the game itself and disappears when the game expires.
    async chat({ id, player, text }) {
      const msg = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!msg) throw err('Type a message first');
      const { next } = await update(id, (g) => {
        const seat = g.players.find((p) => p.id === player.id || p.id.startsWith(player.id + '~'));
        if (!seat) throw err('Join the table to chat');
        const from = g.players.find((p) => p.id === player.id)?.name || cleanName(player.name);
        g.chat = (g.chat || []).concat({ n: (g.chatN = (g.chatN || 0) + 1), pid: player.id, from, text: msg, t: Date.now() }).slice(-60);
        return g;
      });
      return next;
    },

    async board() {
      return { results: await store.getResults(30), stats: await store.allStats() };
    },
  };
}
