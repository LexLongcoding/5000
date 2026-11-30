// 5000 dice game — rules engine (shared by the browser and the server).
// Two rule sets: "classic" (5000.joris.re) and "jamain" (family rules, 3–5 dice).
// Every action takes a state and returns a new state.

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

// Classic: score a group of dice where EVERY die must count (0 if any die is dead weight).
export function groupScore(vals) {
  if (!vals.length) return 0;
  if (isStraight(vals)) return 500;
  const c = faceCounts(vals);
  let total = 0;
  for (let f = 1; f <= 6; f++) {
    const n = c[f];
    if (!n) continue;
    if (n >= 3) total += f === 1 ? [0, 0, 0, 1000, 2000, 5000][n] : f * 100 * (n - 2);
    else if (f === 1) total += 100 * n;
    else if (f === 5) total += 50 * n;
    else return 0;
  }
  return total;
}

// Jamain: split kept dice into triples, 1-2-4 strikes and single 1s/5s. Best split wins.
// Returns null if some die can't be used.
export function jamainBest(vals) {
  let best = null;
  const c = faceCounts(vals);
  const acc = { score: 0, singles: 0, triples: [], strikes: 0 };
  const rec = () => {
    const f = c.findIndex((x, i) => i > 0 && x > 0);
    if (f < 0) {
      if (!best || acc.score > best.score || (acc.score === best.score && acc.strikes > best.strikes)) {
        best = { ...acc, triples: acc.triples.map((t) => ({ ...t })) };
      }
      return;
    }
    // every way to use the lowest remaining face
    if (c[f] >= 3) {
      const sc = f === 1 ? 700 : f * 100;
      c[f] -= 3; acc.score += sc; acc.triples.push({ face: f, score: sc });
      rec();
      c[f] += 3; acc.score -= sc; acc.triples.pop();
    }
    if ((f === 1 || f === 2 || f === 4) && c[1] && c[2] && c[4]) {
      c[1]--; c[2]--; c[4]--; acc.score += 1000; acc.strikes++;
      rec();
      c[1]++; c[2]++; c[4]++; acc.score -= 1000; acc.strikes--;
    }
    if (f === 1 || f === 5) {
      const sc = f === 1 ? 100 : 50;
      c[f]--; acc.score += sc; acc.singles += sc;
      rec();
      c[f]++; acc.score -= sc; acc.singles -= sc;
    }
  };
  rec();
  return best;
}

// Points for picking `idx` (indices into roll); 0 if not a legal pick.
export function selectionScore(roll, idx, variant = 'classic') {
  if (!idx.length) return 0;
  if (new Set(idx).size !== idx.length || idx.some((i) => i < 0 || i >= roll.length)) return 0;
  const picked = idx.map((i) => roll[i]);
  if (variant === 'jamain') {
    const b = jamainBest(picked);
    return b ? b.score : 0;
  }
  // classic: combinations in the roll can't be split
  if (isStraight(roll) && picked.length !== 5) return 0;
  const rc = faceCounts(roll);
  const pc = faceCounts(picked);
  for (let f = 1; f <= 6; f++) if (rc[f] >= 3 && pc[f] !== 0 && pc[f] !== rc[f]) return 0;
  return groupScore(picked);
}

// Every legal selection of a roll: [{idx, score}]
export function allSelections(roll, variant = 'classic') {
  const out = [];
  const n = roll.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    const idx = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) idx.push(i);
    const score = selectionScore(roll, idx, variant);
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
const variantOf = (s) => (s.options && s.options.variant) || 'classic';
const diceOf = (s) => (s.options && s.options.dice) || 5;

export function rulesLabel(options = {}) {
  return options.variant === 'jamain' ? `Jamain rules · ${options.dice || 5} dice` : `Classic rules${options.rule50 ? ' · rule of 50' : ''}`;
}

export function newStats() {
  return {
    turns: 0, rolls: 0, busts: 0, banks: 0, bankPoints: 0, bestTurn: 0,
    hotDice: 0, offers: 0, takeovers: 0, takeoverBusts: 0,
    setbacks: 0, tiesDealt: 0, tiesTaken: 0, strikes: 0, struck: 0,
    // re-roll gambles by number of dice thrown: [attempts, busts]
    push: { 1: [0, 0], 2: [0, 0], 3: [0, 0], 4: [0, 0], 5: [0, 0] },
    // how many dice were still in hand when the player chose to stop
    stopWith: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    // re-rolls by points at risk (<300, 300-599, 600-999, 1000+): [attempts, busts]
    riskRoll: [[0, 0], [0, 0], [0, 0], [0, 0]],
    // points this turn when the player chose to stop, same buckets
    stopAt: [0, 0, 0, 0],
  };
}
const riskBucket = (pts) => (pts < 300 ? 0 : pts < 600 ? 1 : pts < 1000 ? 2 : 3);
function ensureStats(st) {
  if (!st.riskRoll) st.riskRoll = [[0, 0], [0, 0], [0, 0], [0, 0]];
  if (!st.stopAt) st.stopAt = [0, 0, 0, 0];
  return st;
}

export function newPlayer(id, name, cpu = false) {
  return { id, name: String(name).slice(0, 16), cpu, score: 0, history: [], crosses: 0, entered: false, stats: newStats() };
}

export function normalizeOptions(o = {}) {
  const variant = o.variant === 'jamain' ? 'jamain' : 'classic';
  // Jamain lets the table pick 3, 4 or 5 dice for the whole game; Classic is always 5
  const dice = variant === 'jamain' && [3, 4, 5].includes(Number(o.dice)) ? Number(o.dice) : 5;
  return { variant, dice, rule50: variant === 'classic' && !!o.rule50 };
}

export function newGame(id, host, options = {}) {
  return {
    id, version: 1, sv: 0, status: 'lobby', createdAt: Date.now(), hostId: host.id,
    options: normalizeOptions(options),
    players: [newPlayer(host.id, host.name)],
    current: 0, round: 1,
    turn: null, offer: null, pendingWinner: null, winner: null,
    lastRoll: null, event: null, eventId: 0, log: [], chat: [],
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

function freshTurn(s) {
  return { phase: 'start', points: 0, recorded: 0, diceLeft: diceOf(s), roll: [], kept: [], tookOver: false, firstThrow: true };
}

export function startGame(state) {
  const s = clone(state);
  if (s.players.length < 2) throw new Error('Need at least 2 players');
  s.status = 'playing';
  s.current = 0;
  s.round = 1;
  s.turn = freshTurn(s);
  s.players[0].stats.turns++;
  log(s, `Game started (${rulesLabel(s.options)}) with ${s.players.map((p) => p.name).join(', ')}`);
  event(s, 'start', `${s.players[0].name} goes first`);
  s.version++;
  return s;
}

// ---------- turn flow ----------

function advance(s) {
  const n = s.players.length;
  const classic = variantOf(s) === 'classic';
  s.offer = classic && s.offer && s.offer.from === s.current ? s.offer : null;
  s.current = (s.current + 1) % n;
  if (s.current === 0) {
    s.round++;
    if (classic) {
      // round completed: did anyone finish at exactly 5000?
      const champ = s.players.findIndex((p) => p.score === TARGET);
      if (champ >= 0) return finish(s, champ);
      s.pendingWinner = null;
    }
  }
  s.turn = freshTurn(s);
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
  if (variantOf(s) === 'classic' && p.entered) {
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
  if (dice) s.lastRoll = { id: s.eventId + 1, player: s.current, dice, bust: true };
  event(s, 'bust', text, { dice });
  s.offer = null;
  advance(s);
}

// 1-2-4: every other player loses their latest score line. Returns who was hit.
function knockBack(s) {
  const hit = [];
  s.players.forEach((o, i) => {
    if (i === s.current || !o.history.length) return;
    o.history.pop();
    o.score = o.history.length ? o.history[o.history.length - 1] : 0;
    o.entered = o.history.length > 0;
    o.stats.struck++;
    hit.push(`${o.name} → ${fmt(o.score)}`);
  });
  return hit;
}

// Can any legal pick keep the player at or under 5000?
function playable(s, roll, variant = 'classic') {
  const p = s.players[s.current];
  return allSelections(roll, variant).some((x) => p.score + s.turn.points + x.score <= TARGET);
}

function doRoll(s, rng) {
  const t = s.turn;
  const p = s.players[s.current];
  const V = variantOf(s);
  const n = t.diceLeft;
  const dice = rollDice(n, rng);
  p.stats.rolls++;
  const gamble = !t.firstThrow;
  const rb = riskBucket(t.points);
  ensureStats(p.stats);
  if (gamble) { p.stats.push[n][0]++; p.stats.riskRoll[rb][0]++; }
  t.firstThrow = false;
  if (V === 'classic' && n === 5 && dice.every((v) => v === 1)) {
    p.score = TARGET;
    p.history.push(TARGET);
    s.lastRoll = { id: s.eventId + 1, player: s.current, dice, bust: false };
    log(s, `🎲 FIVE ONES! ${p.name} wins instantly!`);
    return finish(s, s.current);
  }
  if (!allSelections(dice, V).length) {
    if (gamble) { p.stats.push[n][1]++; p.stats.riskRoll[rb][1]++; }
    return bust(s, t.points ? `no score — loses ${fmt(t.points)}` : 'no score', dice);
  }
  if (V === 'jamain' && dice.includes(1) && dice.includes(2) && dice.includes(4) && p.score + t.points + 1000 > TARGET) {
    // 1-2-4 that would go over 5000: everyone else still drops back, but the roller gets nothing and the turn ends
    if (gamble) { p.stats.push[n][1]++; p.stats.riskRoll[rb][1]++; }
    p.stats.strikes++;
    const hit = knockBack(s);
    return bust(s, `1-2-4 💥 would go over 5,000 — ${hit.length ? 'everyone else loses their last score' : 'no points'}${t.points ? `, loses ${fmt(t.points)} waiting` : ''}, turn over${hit.length ? ` (${hit.join(', ')})` : ''}`, dice);
  }
  if (!playable(s, dice, V)) {
    if (gamble) { p.stats.push[n][1]++; p.stats.riskRoll[rb][1]++; }
    return bust(s, `would go over ${fmt(TARGET)}${t.points ? ` — loses ${fmt(t.points)}` : ''}`, dice);
  }
  t.roll = dice;
  t.phase = 'choose';
  s.lastRoll = { id: s.eventId + 1, player: s.current, dice, bust: false };
  event(s, 'roll', `${p.name} rolled`, { dice });
}

// Set aside the chosen dice. Mutates s. Returns 'ok', or 'ended' if the turn/game ended.
function keepDice(s, idx) {
  const V = variantOf(s);
  const p = s.players[s.current];
  const t = s.turn;
  const score = selectionScore(t.roll, idx || [], V);
  if (!score) throw new Error('Those dice don’t score together');
  const picked = idx.map((i) => t.roll[i]);
  let recorded = 0;
  if (V === 'classic') {
    if (p.score + t.points + score > TARGET) throw new Error('That would put you over 5000');
    t.points += score;
  } else {
    if (p.score + t.points + score > TARGET) throw new Error('That would put you over 5,000');
    const b = jamainBest(picked);
    let waiting = b.singles;
    const now = [];
    for (let k = 0; k < b.strikes; k++) now.push({ kind: 'strike', score: 1000 });
    b.triples.forEach((tr) => now.push({ kind: 'triple', score: tr.score, face: tr.face }));
    for (const it of now) {
      if (it.kind === 'triple' && !p.entered) {
        waiting += it.score; // before entering, triples wait like other points
        continue;
      }
      const ns = p.score + it.score;
      if (ns > TARGET) {
        bust(s, `${it.kind === 'strike' ? '1-2-4' : 'triple'} would go over 5,000 — turn forfeited`, null);
        return 'ended';
      }
      p.score = ns;
      p.history.push(ns);
      p.entered = true;
      recorded += it.score;
      t.recorded += it.score;
      if (it.kind === 'strike') {
        p.stats.strikes++;
        const hit = knockBack(s);
        log(s, `💥 ${p.name} rolled 1-2-4! +1,000 recorded (now ${fmt(ns)})${hit.length ? '. Knocked back: ' + hit.join(', ') : ''}`);
        event(s, 'strike', `💥 1-2-4! ${p.name} +1,000${hit.length ? ' — everyone loses their last score' : ''}`);
      } else {
        log(s, `${p.name} recorded a triple: +${fmt(it.score)} (now ${fmt(ns)})`);
        event(s, 'triple', `${p.name} records +${fmt(it.score)}`);
      }
      if (ns === TARGET) {
        finish(s, s.current);
        return 'ended';
      }
    }
    t.points += waiting;
  }
  t.kept.push({ dice: picked, score, recorded });
  t.roll = [];
  if (V === 'jamain') {
    // Jamain house rule: every roll uses all the dice
    t.diceLeft = diceOf(s);
  } else {
    t.diceLeft -= picked.length;
    if (t.diceLeft === 0) {
      t.diceLeft = diceOf(s);
      p.stats.hotDice++;
      log(s, `🔥 ${p.name} used all the dice — rolls all ${t.diceLeft} again`);
    }
  }
  t.phase = 'decide';
  return 'ok';
}

export function canBank(s, extraPoints = 0) {
  const p = s.players[s.current];
  const pts = s.turn.points + extraPoints;
  const total = p.score + pts;
  if (variantOf(s) === 'jamain') {
    if (!p.entered) {
      if (pts < ENTRY) return { ok: false, why: `Need ${ENTRY} this turn to get on the board` };
      if (pts % 100) return { ok: false, why: 'Your first score must end in 00' };
    } else if (total % 100) return { ok: false, why: 'You can only stop on a score ending in 00' };
    if (total > TARGET) return { ok: false, why: 'That would go over 5,000 (turn forfeited)' };
    return { ok: true, why: '', endOnly: pts === 0 };
  }
  if (pts <= 0) return { ok: false, why: '' };
  if (!p.entered && pts < ENTRY) return { ok: false, why: `Need ${ENTRY} in one turn to get on the board` };
  if (s.options.rule50 && total % 100 === 50) return { ok: false, why: 'Rule of 50: can’t stop on a 50' };
  if (total > TARGET) return { ok: false, why: 'Over 5000' };
  return { ok: true, why: '' };
}

function doBank(s) {
  const V = variantOf(s);
  const p = s.players[s.current];
  const t = s.turn;
  if (V === 'jamain' && t.points === 0) {
    log(s, `${p.name} ends the turn at ${fmt(p.score)}`);
    event(s, 'bank', `${p.name} ends the turn`);
    return advance(s);
  }
  const total = p.score + t.points;
  p.score = total;
  p.history.push(total);
  p.crosses = 0;
  p.entered = true;
  p.stats.banks++;
  p.stats.bankPoints += t.points;
  p.stats.bestTurn = Math.max(p.stats.bestTurn, t.points + t.recorded);
  p.stats.stopWith[t.diceLeft]++;
  ensureStats(p.stats);
  p.stats.stopAt[riskBucket(t.points)]++;
  log(s, `${p.name} stops with +${fmt(t.points)} → ${fmt(total)}`);
  let text = `${p.name} +${fmt(t.points)}`;
  if (V === 'jamain') {
    event(s, 'bank', text);
    if (total === TARGET) return finish(s, s.current);
    return advance(s);
  }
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
    if (variantOf(s) !== 'classic') throw new Error('No taking over in these rules');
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
    if (keepDice(s, a.idx) === 'ok') {
      if (a.then === 'bank') {
        const b = canBank(s);
        if (!b.ok) throw new Error(b.why || 'Can’t stop yet');
        doBank(s);
      } else if (a.then === 'roll') doRoll(s, rng);
    }
  } else if (a.type === 'bank') {
    if (t.phase !== 'decide') throw new Error('Keep some dice first');
    const b = canBank(s);
    if (!b.ok) throw new Error(b.why || 'Can’t stop yet');
    doBank(s);
  } else if (a.type === 'continue') {
    if (t.phase !== 'decide') throw new Error('Keep some dice first');
    doRoll(s, rng);
  } else throw new Error('Unknown action');

  s.version++;
  return s;
}

// What would keeping these dice do? Used by the UI and the CPU.
export function previewKeep(s, idx) {
  const V = variantOf(s);
  const t = s.turn;
  const score = selectionScore(t.roll, idx, V);
  if (!score) return { score: 0 };
  const p = s.players[s.current];
  if (p.score + t.points + score > TARGET) return { score, over: true };
  const sim = clone(s);
  let res;
  try {
    res = keepDice(sim, idx);
  } catch {
    return { score: 0 };
  }
  const hot = V === 'classic' && t.roll.length === idx.length;
  if (res === 'ended') {
    const win = sim.status === 'finished';
    return { score, ended: true, win, forfeit: !win, hot };
  }
  const sp = sim.players[s.current];
  return {
    score, hot, left: sim.turn.diceLeft,
    recordedNow: sp.score - p.score,
    waitingAdd: sim.turn.points - t.points,
    total: sp.score + sim.turn.points,
    bank: canBank(sim),
    sim,
  };
}

// ---------- CPU player ----------

export function cpuDecide(s) {
  const V = variantOf(s);
  const p = s.players[s.current];
  const t = s.turn;
  const mustHit = V === 'classic' && s.pendingWinner !== null && s.pendingWinner !== s.current;

  if (t.phase === 'start') {
    const o = s.offer;
    if (V === 'classic' && o && p.entered && p.score + o.points <= TARGET) {
      const take = o.diceLeft === 5 || (o.points >= 300 && o.diceLeft >= 3) || (o.points >= 600 && o.diceLeft >= 2);
      if (take) return { type: 'takeover' };
    }
    return { type: 'roll' };
  }
  if (t.phase === 'decide') {
    return shouldBank(s, t.diceLeft, mustHit) ? { type: 'bank' } : { type: 'continue' };
  }
  // choose dice
  const n = t.roll.length;
  const opts = allSelections(t.roll, V)
    .map((x) => ({ ...x, pv: previewKeep(s, x.idx) }))
    .filter((x) => x.pv.score && !x.pv.over && !x.pv.forfeit);
  const win = opts.find((x) => x.pv.win);
  if (win) return { type: 'keep', idx: win.idx, then: 'roll' };
  const value = (x) => (x.pv.recordedNow || 0) + (x.pv.waitingAdd || 0);
  let pick;
  if (V === 'classic') {
    const room = TARGET - p.score - t.points;
    const exact = opts.find((x) => x.score === room);
    const hot = opts.filter((x) => x.idx.length === n).sort((a, b) => b.score - a.score)[0];
    const best = [...opts].sort((a, b) => b.score - a.score || a.idx.length - b.idx.length)[0];
    const minimal = opts.filter((x) => x.idx.length === 1).sort((a, b) => b.score - a.score)[0];
    pick = exact || hot || best;
    if (!exact && !hot && minimal && n - best.idx.length <= 1 && n - 1 >= 3 && t.points + minimal.score < 400) pick = minimal;
  } else {
    pick = [...opts].sort((a, b) => value(b) - value(a) || a.idx.length - b.idx.length)[0];
  }
  if (!pick) {
    // only forfeiting picks left: take the smallest
    const any = allSelections(t.roll, V).sort((a, b) => a.score - b.score)[0];
    return { type: 'keep', idx: any.idx, then: 'roll' };
  }
  const then = pick.pv.sim && shouldBank(pick.pv.sim, pick.pv.sim.turn.diceLeft, mustHit) ? 'bank' : 'roll';
  return { type: 'keep', idx: pick.idx, then };
}

function shouldBank(s, diceLeft, mustHit5000) {
  const V = variantOf(s);
  const p = s.players[s.current];
  const pts = s.turn.points;
  const total = p.score + pts;
  const b = canBank(s);
  if (!b.ok) return false;
  if (total === TARGET) return true;
  if (mustHit5000) return false;
  if (V === 'jamain') {
    if (pts === 0) return false; // nothing at risk: keep rolling
    if (!p.entered) return true; // get on the board as soon as allowed
  }
  const room = TARGET - total;
  if (room < 50) return true;
  if (V === 'jamain' && room <= 300) return true;
  if (V === 'classic' && room <= 300 && diceLeft <= 2) return true;
  // Jamain: every roll uses all the dice, so the risk only depends on how many dice the game uses
  const thr = V === 'jamain' ? ({ 3: 300, 4: 600, 5: 1200 }[diceOf(s)] || 600) : { 1: 200, 2: 300, 3: 400, 4: 700, 5: 2000 }[diceLeft];
  const leader = Math.max(...s.players.map((o) => o.score));
  const bold = leader - total > 2000 ? 1.4 : 1;
  return pts >= thr * bold;
}
