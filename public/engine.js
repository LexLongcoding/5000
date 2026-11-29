// 5000 dice game — rules engine (shared by the browser and the server).
// Pure functions: every action takes a state and returns a new state.

export const TARGET = 5000;
export const ENTRY = 500;
export const MAX_PLAYERS = 6;

// ---------- scoring ----------

const faceCounts = (vals) => {
  const c = [0, 0, 0, 0, 0, 0, 0];
  vals.forEach((v) => c[v]++);
  return c;
};

export const isStraight = (vals) => {
  if (vals.length !== 5) return false;
  const s = [...vals].sort((a, b) => a - b).join('');
  return s === '12345' || s === '23456';
};

// Score a group of dice where EVERY die must count. Returns 0 if any die is dead weight.
export function groupScore(vals) {
  if (!vals.length) return 0;
  if (isStraight(vals)) return 500;
  const c = faceCounts(vals);
  let total = 0;
  for (let f = 1; f <= 6; f++) {
    const n = c[f];
    if (!n) continue;
    if (n >= 3) {
      total += f === 1 ? [0, 0, 0, 1000, 2000, 5000][n] : f * 100 * (n - 2);
    } else if (f === 1) total += 100 * n;
    else if (f === 5) total += 50 * n;
    else return 0;
  }
  return total;
}

// Is picking `idx` (indices into roll) a legal choice? Combinations in the roll cannot be split.
export function selectionScore(roll, idx) {
  if (!idx.length) return 0;
  if (new Set(idx).size !== idx.length || idx.some((i) => i < 0 || i >= roll.length)) return 0;
  const picked = idx.map((i) => roll[i]);
  if (isStraight(roll) && picked.length !== 5) return 0;
  const rc = faceCounts(roll);
  const pc = faceCounts(picked);
  for (let f = 1; f <= 6; f++) {
    if (rc[f] >= 3 && pc[f] !== 0 && pc[f] !== rc[f]) return 0;
  }
  return groupScore(picked);
}

// Every legal selection of a roll: [{idx, score}]
export function allSelections(roll) {
  const out = [];
  const n = roll.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    const idx = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) idx.push(i);
    const score = selectionScore(roll, idx);
    if (score > 0) out.push({ idx, score });
  }
  return out;
}

// ---------- helpers ----------

const clone = (o) => JSON.parse(JSON.stringify(o));
export const defaultRng = () => {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] / 4294967296;
  }
  return Math.random();
};
const rollDice = (n, rng) => Array.from({ length: n }, () => 1 + Math.floor(rng() * 6));
const fmt = (n) => n.toLocaleString('en-US');

export function newStats() {
  return {
    turns: 0, rolls: 0, busts: 0, banks: 0, bankPoints: 0, bestTurn: 0,
    hotDice: 0, offers: 0, takeovers: 0, takeoverBusts: 0,
    setbacks: 0, tiesDealt: 0, tiesTaken: 0,
    // re-roll gambles by number of dice thrown: [attempts, busts]
    push: { 1: [0, 0], 2: [0, 0], 3: [0, 0], 4: [0, 0], 5: [0, 0] },
    // how many dice were still in hand when the player chose to stop
    stopWith: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  };
}

export function newPlayer(id, name, cpu = false) {
  return { id, name: String(name).slice(0, 16), cpu, score: 0, history: [], crosses: 0, entered: false, stats: newStats() };
}

export function newGame(id, host, options = {}) {
  return {
    id, version: 1, status: 'lobby', createdAt: Date.now(), hostId: host.id,
    options: { rule50: !!options.rule50 },
    players: [newPlayer(host.id, host.name)],
    current: 0, round: 1,
    turn: null, offer: null, pendingWinner: null, winner: null,
    lastRoll: null, event: null, eventId: 0, log: [],
  };
}

function log(s, text) {
  s.log.push({ t: Date.now(), text });
  if (s.log.length > 40) s.log.splice(0, s.log.length - 40);
}
function event(s, type, text, extra = {}) {
  s.eventId++;
  s.event = { id: s.eventId, type, text, player: s.current, ...extra };
}

function freshTurn() {
  return { phase: 'start', points: 0, diceLeft: 5, roll: [], kept: [], tookOver: false, firstThrow: true };
}

export function startGame(state) {
  const s = clone(state);
  if (s.players.length < 2) throw new Error('Need at least 2 players');
  s.status = 'playing';
  s.current = 0;
  s.round = 1;
  s.turn = freshTurn();
  s.players[0].stats.turns++;
  log(s, `Game started with ${s.players.map((p) => p.name).join(', ')}`);
  event(s, 'start', `${s.players[0].name} goes first`);
  s.version++;
  return s;
}

// ---------- turn flow ----------

function advance(s) {
  const n = s.players.length;
  s.offer = s.offer && s.offer.from === s.current ? s.offer : null;
  s.current = (s.current + 1) % n;
  if (s.current === 0) {
    s.round++;
    // round completed: did anyone finish at exactly 5000?
    const champ = s.players.findIndex((p) => p.score === TARGET);
    if (champ >= 0) return finish(s, champ);
    s.pendingWinner = null;
  }
  s.turn = freshTurn();
  s.players[s.current].stats.turns++;
  const p = s.players[s.current];
  if (s.offer && p.entered && s.offer.from !== s.current) p.stats.offers++;
  else s.offer = null;
}

function finish(s, idx) {
  s.status = 'finished';
  s.winner = idx;
  s.turn = null;
  s.offer = null;
  log(s, `🏆 ${s.players[idx].name} wins with ${fmt(s.players[idx].score)}!`);
  s.eventId++;
  s.event = { id: s.eventId, type: 'win', text: `${s.players[idx].name} wins!`, player: idx };
}

function bust(s, reason, dice) {
  const p = s.players[s.current];
  const t = s.turn;
  p.stats.busts++;
  if (t.tookOver) p.stats.takeoverBusts++;
  let text = `${p.name}: ${reason}`;
  if (p.entered) {
    p.crosses++;
    if (p.crosses >= 2) {
      p.history.pop();
      p.score = p.history.length ? p.history[p.history.length - 1] : 0;
      p.entered = p.score > 0;
      p.crosses = 0;
      p.stats.setbacks++;
      text += ` — second cross! Back to ${fmt(p.score)}`;
    } else text += ' — one cross';
  }
  log(s, text);
  s.lastRoll = { id: s.eventId + 1, player: s.current, dice, bust: true };
  event(s, 'bust', text, { dice });
  s.offer = null;
  advance(s);
}

// Can any legal pick keep the player at or under 5000?
function playable(s, roll) {
  const p = s.players[s.current];
  return allSelections(roll).some((x) => p.score + s.turn.points + x.score <= TARGET);
}

function doRoll(s, rng, forcedDice) {
  const t = s.turn;
  const p = s.players[s.current];
  const n = t.diceLeft;
  const dice = forcedDice || rollDice(n, rng);
  p.stats.rolls++;
  if (!t.firstThrow) p.stats.push[n][0]++;
  const gamble = !t.firstThrow;
  t.firstThrow = false;
  if (n === 5 && dice.every((v) => v === 1)) {
    p.score = TARGET;
    p.history.push(TARGET);
    s.lastRoll = { id: s.eventId + 1, player: s.current, dice, bust: false };
    log(s, `🎲 FIVE ONES! ${p.name} wins instantly!`);
    return finish(s, s.current);
  }
  const sels = allSelections(dice);
  if (!sels.length) {
    if (gamble) p.stats.push[n][1]++;
    return bust(s, t.points ? `no score — loses ${fmt(t.points)}` : 'no score', dice);
  }
  if (!playable(s, dice)) {
    if (gamble) p.stats.push[n][1]++;
    return bust(s, `would go over ${fmt(TARGET)}`, dice);
  }
  t.roll = dice;
  t.phase = 'choose';
  s.lastRoll = { id: s.eventId + 1, player: s.current, dice, bust: false };
  event(s, 'roll', `${p.name} rolled`, { dice });
}

export function canBank(s, extraPoints = 0) {
  const p = s.players[s.current];
  const pts = s.turn.points + extraPoints;
  const total = p.score + pts;
  if (pts <= 0) return { ok: false, why: '' };
  if (!p.entered && pts < ENTRY) return { ok: false, why: `Need ${ENTRY} in one turn to get on the board` };
  if (s.options.rule50 && total % 100 === 50) return { ok: false, why: 'Rule of 50: can’t stop on a 50' };
  if (total > TARGET) return { ok: false, why: 'Over 5000' };
  return { ok: true, why: '' };
}

function doBank(s) {
  const p = s.players[s.current];
  const t = s.turn;
  const total = p.score + t.points;
  p.score = total;
  p.history.push(total);
  p.crosses = 0;
  p.entered = true;
  p.stats.banks++;
  p.stats.bankPoints += t.points;
  p.stats.bestTurn = Math.max(p.stats.bestTurn, t.points);
  p.stats.stopWith[t.diceLeft]++;
  log(s, `${p.name} stops with +${fmt(t.points)} → ${fmt(total)}`);
  let text = `${p.name} +${fmt(t.points)}`;
  // deadly tie: matching score gets crossed out on opponents' sheets
  s.players.forEach((o, i) => {
    if (i === s.current || !o.history.includes(total)) return;
    const wasCurrent = o.score === total;
    o.history = o.history.filter((h) => h !== total);
    if (wasCurrent) {
      o.score = o.history.length ? o.history[o.history.length - 1] : 0;
      o.entered = o.score > 0;
      o.crosses = 0;
      o.stats.tiesTaken++;
      p.stats.tiesDealt++;
      log(s, `☠️ Deadly tie! ${o.name} knocked back to ${fmt(o.score)}`);
      text += ` ☠️ knocks ${o.name} back to ${fmt(o.score)}`;
      if (s.pendingWinner === i) s.pendingWinner = null;
    }
  });
  s.offer = { from: s.current, points: t.points, diceLeft: t.diceLeft, name: p.name };
  if (total === TARGET) {
    s.pendingWinner = s.current;
    log(s, `${p.name} hit exactly 5000! The round finishes — others can still steal it.`);
    text = `${p.name} hits 5000!`;
    s.offer = null;
  }
  event(s, 'bank', text);
  advance(s);
}

// ---------- public action entry ----------

export function applyAction(state, playerId, action, rng = defaultRng) {
  if (state.status !== 'playing') throw new Error('Game is not running');
  const s = clone(state);
  const p = s.players[s.current];
  if (action.type !== 'cpu' && p.id !== playerId) throw new Error('Not your turn');
  if (action.type === 'cpu' && !p.cpu) throw new Error('Not a CPU turn');
  const a = action.type === 'cpu' ? cpuDecide(s) : action;
  const t = s.turn;

  if (a.type === 'roll') {
    if (t.phase !== 'start') throw new Error('Already rolled');
    s.offer = null;
    doRoll(s, rng);
  } else if (a.type === 'takeover') {
    if (t.phase !== 'start' || !s.offer || !p.entered) throw new Error('No score to take over');
    if (p.score + s.offer.points > TARGET) throw new Error('That would put you over 5000');
    t.points = s.offer.points;
    t.diceLeft = s.offer.diceLeft;
    t.tookOver = true;
    t.firstThrow = false;
    p.stats.takeovers++;
    log(s, `${p.name} takes over ${s.offer.name}’s ${fmt(s.offer.points)} with ${t.diceLeft} dice`);
    s.offer = null;
    doRoll(s, rng);
  } else if (a.type === 'keep') {
    if (t.phase !== 'choose') throw new Error('Nothing to keep');
    const score = selectionScore(t.roll, a.idx || []);
    if (!score) throw new Error('Those dice don’t score together');
    if (p.score + t.points + score > TARGET) throw new Error('That would put you over 5000');
    const picked = a.idx.map((i) => t.roll[i]);
    t.points += score;
    t.kept.push({ dice: picked, score });
    t.diceLeft -= picked.length;
    t.roll = [];
    if (t.diceLeft === 0) {
      t.diceLeft = 5;
      p.stats.hotDice++;
      log(s, `🔥 ${p.name} used all five dice — rolls all 5 again`);
    }
    t.phase = 'decide';
    const then = a.then || 'decide';
    if (then === 'bank') {
      const b = canBank(s);
      if (!b.ok) throw new Error(b.why);
      doBank(s);
    } else if (then === 'roll') {
      doRoll(s, rng);
    }
  } else if (a.type === 'bank') {
    if (t.phase !== 'decide') throw new Error('Keep some dice first');
    const b = canBank(s);
    if (!b.ok) throw new Error(b.why);
    doBank(s);
  } else if (a.type === 'continue') {
    if (t.phase !== 'decide') throw new Error('Keep some dice first');
    doRoll(s, rng);
  } else throw new Error('Unknown action');

  s.version++;
  return s;
}

// ---------- CPU player ----------

export function cpuDecide(s) {
  const p = s.players[s.current];
  const t = s.turn;
  const someoneAt5000 = s.pendingWinner !== null && s.pendingWinner !== s.current;

  if (t.phase === 'start') {
    const o = s.offer;
    if (o && p.entered && p.score + o.points <= TARGET) {
      const take = o.diceLeft === 5 || (o.points >= 300 && o.diceLeft >= 3) || (o.points >= 600 && o.diceLeft >= 2);
      if (take) return { type: 'takeover' };
    }
    return { type: 'roll' };
  }
  if (t.phase === 'decide') {
    return shouldBank(s, 0, t.diceLeft, someoneAt5000) ? { type: 'bank' } : { type: 'continue' };
  }
  // choose dice
  const room = TARGET - p.score - t.points;
  const sels = allSelections(t.roll).filter((x) => x.score <= room);
  const n = t.roll.length;
  const exact = sels.find((x) => x.score === room);
  let pick;
  if (exact) pick = exact;
  else {
    const hot = sels.filter((x) => x.idx.length === n).sort((a, b) => b.score - a.score)[0];
    const best = [...sels].sort((a, b) => b.score - a.score || a.idx.length - b.idx.length)[0];
    const minimal = [...sels].filter((x) => x.idx.length === 1).sort((a, b) => b.score - a.score)[0];
    pick = hot || best;
    if (!hot && minimal && n - best.idx.length <= 1 && n - 1 >= 3 && t.points + minimal.score < 400) pick = minimal;
  }
  const left = n - pick.idx.length === 0 ? 5 : n - pick.idx.length;
  const then = shouldBank(s, pick.score, left, someoneAt5000) ? 'bank' : 'roll';
  return { type: 'keep', idx: pick.idx, then };
}

function shouldBank(s, extra, diceLeft, mustHit5000) {
  const p = s.players[s.current];
  const pts = s.turn.points + extra;
  const total = p.score + pts;
  if (!canBank(s, extra).ok) return false;
  if (total === TARGET) return true;
  if (mustHit5000) return false;
  const room = TARGET - total;
  if (room < 50) return true;
  if (room <= 300 && diceLeft <= 2) return true;
  const thr = { 1: 200, 2: 300, 3: 400, 4: 700, 5: 2000 }[diceLeft];
  // play a little bolder when trailing badly
  const leader = Math.max(...s.players.map((o) => o.score));
  const bold = leader - total > 2000 ? 1.4 : 1;
  return pts >= thr * bold;
}

// Points a selection would earn — handy for UI previews.
export function previewKeep(s, idx) {
  const t = s.turn;
  const score = selectionScore(t.roll, idx);
  if (!score) return { score: 0 };
  const p = s.players[s.current];
  const over = p.score + t.points + score > TARGET;
  const left = t.roll.length - idx.length || 5;
  const bank = canBank(s, score);
  return { score, over, left, hot: t.roll.length === idx.length, bank };
}
