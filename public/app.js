import * as E from './engine.js';
import { makeService } from './service.js';
import { makeLocalStore } from './local-store.js';

// ---------- basics ----------
const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const LS = {
  get(k, d = null) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const me = {
  id: LS.get('d5k_id') || (() => { const id = 'u' + Math.random().toString(36).slice(2, 10); LS.set('d5k_id', id); return id; })(),
  name: LS.get('d5k_name', ''),
};
const gv = () => document.getElementById('gv') || app;
const controls = (p) => p && !p.cpu && (p.id === me.id || p.id.startsWith(me.id + '~'));

// ---------- backend: online (Vercel API) or this-device-only ----------
let mode = 'device';
let storage = 'device';
let storageError = '';
let local = null;

async function detectBackend() {
  try {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 4000);
    const r = await fetch('api/ping', { cache: 'no-store', signal: ctl.signal });
    const j = await r.json();
    if (j.ok) { mode = 'online'; storage = j.storage; storageError = j.error || ''; return; }
  } catch {}
  mode = 'device';
  local = makeService(makeLocalStore('d5k_device'));
}

async function call(op, body = {}) {
  if (mode === 'online') {
    const isGet = ['lobby', 'game', 'board'].includes(op);
    const url = 'api/' + op + (op === 'game' ? '?id=' + encodeURIComponent(body.id) : '');
    let r;
    try {
      r = await fetch(url, isGet ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw new Error('No connection — check your internet');
    }
    const j = await r.json().catch(() => ({ error: 'Server problem' }));
    if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong'), { stale: j.stale });
    return j;
  }
  return local[op === 'game' ? 'get' : op](body);
}

// ---------- UI state ----------
const S = {
  game: null, sel: new Set(), selKey: '', animRollId: null, eventId: null,
  rolling: false, rollFaces: null, busy: false, lastChange: 0, lastEventType: '',
  timers: [], addingLocal: false, opponents: Number(LS.get('d5k_cpus', 1)),
};
function clearTimers() { S.timers.forEach(clearInterval); S.timers = []; }
function every(ms, fn) { S.timers.push(setInterval(fn, ms)); }

let toastTimer;
function toast(text, kind = '', ms = 2200) {
  toastEl.className = 'toast ' + kind;
  toastEl.innerHTML = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), ms);
}
toastEl.addEventListener('click', () => (toastEl.hidden = true));

function setWho() {
  document.getElementById('who').innerHTML = me.name ? `<a href="#/name" style="color:#fff">👤 ${esc(me.name)}</a>` : '';
}

// ---------- router ----------
async function route() {
  clearTimers();
  toastEl.hidden = true;
  document.getElementById('chatdock')?.remove();
  const h = location.hash.slice(1) || '/';
  const tab = h.startsWith('/scores') ? 'scores' : h.startsWith('/stats') ? 'stats' : h.startsWith('/rules') ? 'rules' : 'play';
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  setWho();
  window.scrollTo(0, 0);
  if (h.startsWith('/rules')) return viewRules();
  if (!me.name || h.startsWith('/name')) return viewName(h.startsWith('/name') ? '/' : h);
  if (h.startsWith('/scores')) return viewScores();
  if (h.startsWith('/stats')) return viewStats();
  const m = h.match(/^\/g\/([A-Za-z0-9]+)/);
  if (m) return viewGame(m[1].toUpperCase());
  return viewHome();
}
window.addEventListener('hashchange', route);
const go = (h) => (location.hash = h);

// ---------- name ----------
function viewName(next) {
  app.innerHTML = `
    <h1>Welcome to 5000! 🎲</h1>
    <p>What's your name?</p>
    <form id="f">
      <input type="text" id="nm" maxlength="16" autocomplete="nickname" placeholder="Your name" value="${esc(me.name)}">
      <button class="btn" type="submit">Continue</button>
    </form>
    <p class="muted small">Your name shows on the scoreboard. It's saved on this phone.</p>`;
  const nm = document.getElementById('nm');
  nm.focus();
  document.getElementById('f').onsubmit = (e) => {
    e.preventDefault();
    const v = nm.value.replace(/[<>]/g, '').trim().slice(0, 16);
    if (!v) return nm.focus();
    me.name = v;
    LS.set('d5k_name', v);
    setWho();
    if (location.hash.slice(1) === next) route();
    else go(next);
  };
}

// ---------- home ----------
async function viewHome() {
  const rule50 = LS.get('d5k_rule50') === '1';
  const variant = LS.get('d5k_variant', 'classic') === 'jamain' ? 'jamain' : 'classic';
  const dice = [3, 4, 5].includes(Number(LS.get('d5k_dice', 5))) ? Number(LS.get('d5k_dice', 5)) : 5;
  const banner =
    mode === 'device'
      ? `<div class="banner">📱 <b>This-phone mode.</b> No game server found, so games are played on this phone only (against the computer, or passing the phone around).</div>`
      : storage === 'error'
        ? `<div class="banner err">⚠️ The game can't reach its database right now${storageError ? ` (${esc(storageError)})` : ''}. Online games won't work until this is fixed.</div>`
      : storage === 'memory'
        ? `<div class="banner err">⚠️ Online play isn't fully set up: the free database hasn't been connected yet, so games may vanish. See the setup guide (step 4).</div>`
        : '';
  app.innerHTML = `
    ${banner}
    <h1>Hi, ${esc(me.name)}! 👋</h1>
    <div id="resume"></div>
    <div class="card">
      <h2 style="margin-top:.2rem">Which rules?</h2>
      <div class="seg" id="variant">
        <button data-v="classic" class="${variant === 'classic' ? 'on' : ''}">Classic</button>
        <button data-v="jamain" class="${variant === 'jamain' ? 'on' : ''}">Jamain rules</button>
      </div>
      <div id="jopts" ${variant === 'jamain' ? '' : 'hidden'}>
        <p class="small muted" style="text-align:center;margin-bottom:.2rem">How many dice? (used for every roll this game)</p>
        <div class="seg" id="dicecount">
          ${[3, 4, 5].map((n) => `<button data-n="${n}" class="${dice === n ? 'on' : ''}">${n} dice</button>`).join('')}
        </div>
      </div>
      <label class="check" id="r50wrap" ${variant === 'classic' ? '' : 'hidden'}><input type="checkbox" id="r50" ${rule50 ? 'checked' : ''}> Rule of 50 (can't stop on a score ending in 50)</label>
      <p class="small muted" style="margin-bottom:0"><a href="#/rules">What's the difference?</a></p>
    </div>
    <div class="card">
      <h2 style="margin-top:.2rem">Play against the computer</h2>
      <p class="muted small" style="text-align:center">How many computer players?</p>
      <div class="stepper"><button id="minus" aria-label="fewer">−</button><b id="opp">${S.opponents}</b><button id="plus" aria-label="more">+</button></div>
      <button class="btn" id="solo">🎲 Start game</button>
    </div>
    <div class="card">
      <h2 style="margin-top:.2rem">Play with family</h2>
      ${mode === 'online'
        ? `<p class="small muted">Start a table, then others open this website on their phone and tap <b>Join</b>.</p>`
        : `<p class="small muted">Everyone plays on this phone, taking turns.</p>`}
      <button class="btn blue" id="table">👥 ${mode === 'online' ? 'Start a new table' : 'Set up a pass-the-phone game'}</button>
    </div>
    ${mode === 'online' ? `<h2>Tables waiting for players</h2><div id="open"><p class="muted">Looking…</p></div>` : ''}
`;

  const opp = document.getElementById('opp');
  document.getElementById('minus').onclick = () => { S.opponents = Math.max(1, S.opponents - 1); opp.textContent = S.opponents; LS.set('d5k_cpus', S.opponents); };
  document.getElementById('plus').onclick = () => { S.opponents = Math.min(5, S.opponents + 1); opp.textContent = S.opponents; LS.set('d5k_cpus', S.opponents); };
  document.getElementById('r50').onchange = (e) => LS.set('d5k_rule50', e.target.checked ? '1' : '0');
  const opts = () => ({ player: me, rule50: LS.get('d5k_rule50') === '1', variant: LS.get('d5k_variant', 'classic'), dice: Number(LS.get('d5k_dice', 5)) || 5 });
  document.querySelectorAll('#variant button').forEach((b) => (b.onclick = () => {
    LS.set('d5k_variant', b.dataset.v);
    document.querySelectorAll('#variant button').forEach((x) => x.classList.toggle('on', x === b));
    document.getElementById('jopts').hidden = b.dataset.v !== 'jamain';
    document.getElementById('r50wrap').hidden = b.dataset.v !== 'classic';
  }));
  document.querySelectorAll('#dicecount button').forEach((b) => (b.onclick = () => {
    LS.set('d5k_dice', b.dataset.n);
    document.querySelectorAll('#dicecount button').forEach((x) => x.classList.toggle('on', x === b));
  }));

  document.getElementById('solo').onclick = guard(async () => {
    const g = await call('create', { ...opts(), cpus: S.opponents, open: false });
    await call('start', { id: g.id, player: me });
    go('/g/' + g.id);
  });
  document.getElementById('table').onclick = guard(async () => {
    const g = await call('create', { ...opts(), cpus: 0, open: mode === 'online' });
    go('/g/' + g.id);
  });

  // resume last game
  const last = LS.get('d5k_last');
  if (last) {
    call('game', { id: last }).then((g) => {
      if (g && (g.status === 'playing' || g.status === 'lobby') && g.players.some(controls)) {
        const el = document.getElementById('resume');
        if (el) el.innerHTML = `<button class="btn gold" onclick="location.hash='#/g/${esc(g.id)}'">▶️ Back to your game<span class="sub">${esc(g.players.map((p) => p.name).join(', '))}</span></button>`;
      }
    }).catch(() => {});
  }

  if (mode === 'online') {
    const loadOpen = async () => {
      const el = document.getElementById('open');
      if (!el) return;
      try {
        const list = await call('lobby');
        el.innerHTML = list.length
          ? list.map((t) => `
            <div class="card table-item">
              <div><b>${esc(t.host)}'s table</b><br><span class="small muted">${esc(t.rules || '')}<br>${esc(t.players.join(', '))} · ${t.players.length}/6</span></div>
              <button class="btn" data-join="${esc(t.id)}">Join</button>
            </div>`).join('')
          : `<p class="muted">No open tables right now. Start one above!</p>`;
        el.querySelectorAll('[data-join]').forEach((b) => (b.onclick = guard(async () => {
          await call('join', { id: b.dataset.join, player: me });
          go('/g/' + b.dataset.join);
        })));
      } catch (e) {
        el.innerHTML = `<p class="muted">${esc(e.message)}</p>`;
      }
    };
    loadOpen();
    every(3000, () => document.visibilityState === 'visible' && loadOpen());
  }
}

// run an async click handler with error toast + double-tap protection
function guard(fn) {
  let running = false;
  return async (...a) => {
    if (running) return;
    running = true;
    try { await fn(...a); } catch (e) { toast('😕 ' + esc(e.message), 'bust', 3000); } finally { running = false; }
  };
}

// ---------- game ----------
async function viewGame(id) {
  app.innerHTML = `<div id="gv"><p class="muted">Loading game…</p></div>`;
  S.game = null;
  S.sel = new Set();
  S.addingLocal = false;
  try {
    const g = await call('game', { id });
    S.animRollId = g.lastRoll?.id ?? null; // don't replay old animations
    S.eventId = g.event?.id ?? null;
    S.game = g;
    S.lastChange = Date.now();
    LS.set('d5k_last', g.id);
    S.chatSeen = (g.chat || []).at(-1)?.n || 0;
    S.chatLast = S.chatSeen;
    renderGame();
    updateChat(g);
  } catch (e) {
    app.innerHTML = `<div class="banner err">${esc(e.message)}</div><a class="btn" href="#/">Back to start</a>`;
    return;
  }
  if (mode === 'online') {
    every(1200, async () => {
      if (document.visibilityState !== 'visible' || S.busy || !S.game) return;
      try {
        const g = await call('game', { id });
        if (S.game && g.version !== S.game.version) setGame(g);
      } catch {}
    });
  }
  every(350, cpuTick);
}

function setGame(g) {
  const prev = S.game;
  S.game = g;
  updateChat(g);
  S.lastChange = Date.now();
  if (prev && prev.status === 'lobby' && g.status === 'playing') S.eventId = null;
  const newRoll = g.lastRoll && g.lastRoll.id !== S.animRollId;
  const newEvent = g.event && g.event.id !== S.eventId;
  if (newEvent) { S.eventId = g.event.id; S.lastEventType = g.event.type; }
  if (newRoll) {
    S.animRollId = g.lastRoll.id;
    animateRoll(g.lastRoll.dice, () => newEvent && showEvent(g.event));
  } else {
    if (newEvent) showEvent(g.event);
    renderGame();
  }
}

function showEvent(ev) {
  const g = S.game;
  const who = g.players[ev.player];
  if (ev.type === 'bust') {
    toast(`${/over 5,000/.test(ev.text) ? '😬 Over 5,000!' : '😬 No score!'}<div class="small" style="font-weight:600;margin-top:.3rem">${esc(ev.text)}</div>`, 'bust', 2600);
    if (controls(who) && navigator.vibrate) navigator.vibrate(200);
  } else if (ev.type === 'bank') toast(`✅ ${esc(ev.text)}`, '', 2200);
  else if (ev.type === 'win') toast(`🏆 ${esc(ev.text)}`, 'win', 3500);
  else if (ev.type === 'start') toast(`🎲 ${esc(ev.text)}`, '', 1800);
  else if (ev.type === 'strike') toast(esc(ev.text), 'win', 3000);
  else if (ev.type === 'triple') toast(`📝 ${esc(ev.text)}`, '', 2000);
}

function animateRoll(dice, done) {
  S.rolling = true;
  S.rollFaces = dice.map(() => 1 + Math.floor(Math.random() * 6));
  renderGame();
  const spin = setInterval(() => {
    document.querySelectorAll('.die.rolling').forEach((d) => (d.dataset.v = 1 + Math.floor(Math.random() * 6)));
  }, 90);
  setTimeout(() => {
    clearInterval(spin);
    S.rolling = false;
    S.justLanded = true;
    renderGame();
    S.justLanded = false;
    const g = S.game;
    if (g && g.status === 'playing' && controls(g.players[g.current]) && g.turn.phase === 'choose') {
      const felt = document.querySelector('.felt');
      const r = felt && felt.getBoundingClientRect();
      if (r && r.top > 80) felt.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    done && done();
  }, 800);
}

function cpuTick() {
  const g = S.game;
  if (!g || g.status !== 'playing' || S.busy || S.rolling) return;
  const cur = g.players[g.current];
  if (!cur.cpu) return;
  const quiet = Date.now() - S.lastChange;
  const iDrive = mode === 'device' || g.hostId === me.id || quiet > 7000;
  const wait = ['bust', 'bank', 'start'].includes(S.lastEventType) && g.turn.phase === 'start' ? 2400 : g.turn.phase === 'choose' ? 1800 : 1200;
  if (iDrive && quiet > wait) act({ type: 'cpu' }, true);
}

async function act(action, silent = false) {
  if (S.busy) return;
  const g = S.game;
  const cur = g.players[g.current];
  S.busy = true;
  if (!silent) renderGame();
  try {
    const next = await call('act', { id: g.id, player: { id: controls(cur) ? cur.id : me.id }, action, version: g.sv || 0 });
    S.busy = false;
    S.sel = new Set();
    setGame(next);
  } catch (e) {
    S.busy = false;
    if (!e.stale && !silent) toast('😕 ' + esc(e.message), 'bust', 2600);
    try { setGame(await call('game', { id: g.id })); } catch {}
  }
}

async function lobbyOp(op, extra = {}) {
  try {
    const g = await call(op, { id: S.game.id, player: me, ...extra });
    setGame(g);
    return g;
  } catch (e) {
    toast('😕 ' + esc(e.message), 'bust', 3000);
  }
}

function renderGame() {
  const g = S.game;
  if (!g) return;
  if (g.status === 'cancelled') {
    gv().innerHTML = `<h1>Table closed</h1><p>The host closed this table.</p><a class="btn" href="#/">Back to start</a>`;
    return;
  }
  if (g.status === 'lobby') return renderLobby(g);
  renderTable(g);
}

function renderLobby(g) {
  const isHost = g.hostId === me.id;
  const amIn = g.players.some((p) => p.id === me.id);
  const full = g.players.length >= E.MAX_PLAYERS;
  const link = location.origin + location.pathname + '#/g/' + g.id;
  gv().innerHTML = `
    <h1>${mode === 'online' ? `Table <span class="code">${esc(g.id)}</span>` : 'Who is playing?'}</h1>
    <p class="small muted">📜 ${esc(E.rulesLabel(g.options))}</p>
    <div class="card">
      <h3 style="margin-top:0">Players (${g.players.length} of 6)</h3>
      ${g.players.map((p, i) => `
        <div class="seat">
          <span>${p.cpu ? '🤖' : '🙂'} ${esc(p.name)} ${p.id === g.hostId ? '<span class="small muted">(host)</span>' : ''}${i === 0 ? ' <span class="small muted">goes first</span>' : ''}</span>
          ${(isHost && p.id !== me.id) || (p.id.startsWith(me.id + '~')) ? `<button class="x" data-rm="${esc(p.id)}">Remove</button>` : ''}
        </div>`).join('')}
    </div>
    ${!amIn ? `<button class="btn" id="join" ${full ? 'disabled' : ''}>Join as ${esc(me.name)}</button>` : ''}
    ${amIn && !full ? `
      ${isHost ? `<button class="btn alt" id="cpu">🤖 Add a computer player</button>` : ''}
      ${S.addingLocal
        ? `<div class="card"><p style="margin-top:0">Name of the person playing on <b>this</b> phone:</p>
            <input type="text" id="lname" maxlength="16" placeholder="Name">
            <div class="row"><button class="btn alt" id="lcancel">Cancel</button><button class="btn" id="ladd">Add</button></div></div>`
        : `<button class="btn alt" id="local">🙂 Add a player on this phone</button>`}` : ''}
    ${mode === 'online' && amIn ? `<button class="btn alt" id="share">📨 Send the invite link</button>
      <p class="small muted">Or they can open the website and tap <b>Join</b> under "Tables waiting".</p>` : ''}
    ${isHost
      ? `<button class="btn gold" id="start" ${g.players.length < 2 ? 'disabled' : ''}>▶️ Start the game</button>
         ${g.players.length < 2 ? `<p class="small muted" style="text-align:center">Waiting for at least one more player…</p>` : ''}
         <button class="btn red" id="cancel">Close this table</button>`
      : amIn ? `<p class="muted" style="text-align:center">Waiting for ${esc(g.players[0] && g.players.find((p) => p.id === g.hostId)?.name)} to start…</p>
         <button class="btn red" id="leave">Leave table</button>` : ''}`;

  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  const app = gv();
  on('join', guard(() => lobbyOp('join')));
  on('cpu', guard(() => lobbyOp('addCpu')));
  on('local', () => { S.addingLocal = true; renderGame(); document.getElementById('lname').focus(); });
  on('lcancel', () => { S.addingLocal = false; renderGame(); });
  on('ladd', guard(async () => {
    const nm = document.getElementById('lname').value.replace(/[<>]/g, '').trim();
    if (!nm) return;
    S.addingLocal = false;
    const n = g.players.filter((p) => p.id.startsWith(me.id + '~')).length + 2;
    await lobbyOp('join', { player: { id: me.id + '~' + n + Math.random().toString(36).slice(2, 5), name: nm } });
  }));
  on('share', async () => {
    const data = { title: '5000 dice game', text: `Join my 5000 dice game! Table ${g.id}`, url: link };
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(link); toast('📋 Link copied — paste it in a text message'); }
    } catch {}
  });
  on('start', guard(() => lobbyOp('start')));
  on('cancel', guard(async () => { await lobbyOp('removePlayer', { target: me.id }); go('/'); }));
  on('leave', guard(async () => { await lobbyOp('removePlayer', { target: me.id }); go('/'); }));
  app.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = guard(() => lobbyOp('removePlayer', { target: b.dataset.rm }))));
}

const dieHtml = (v, cls = '', attrs = '') => `<div class="die ${cls}" data-v="${v}" ${attrs}>${'<i class="pip"></i>'.repeat(9)}</div>`;

function playersStrip(g) {
  return `<div class="players">${g.players.map((p, i) => `
    <div class="pl ${g.status === 'playing' && i === g.current ? 'now' : ''}">
      <div class="ln"><span class="nm">${p.cpu ? '🤖 ' : ''}${esc(p.name)}</span><span class="sc ${p.entered ? '' : 'zero'}">${fmt(p.score)}${p.crosses ? ` <span class="cr" title="crosses">${'✕'.repeat(p.crosses)}</span>` : ''}</span></div>
      <div class="bar5k"><i style="width:${Math.min(100, p.score / 50)}%"></i></div>
    </div>`).join('')}</div>`;
}

// best legal set of dice to keep from the current roll
function bestPick(g) {
  const V = g.options.variant || 'classic';
  const opts = E.allSelections(g.turn.roll, V).map((x) => ({ ...x, pv: E.previewKeep(g, x.idx) })).filter((x) => x.pv.score && !x.pv.over && !x.pv.forfeit);
  const val = (x) => (x.pv.win ? 1e9 : 0) + (x.pv.recordedNow || 0) + (x.pv.waitingAdd ?? x.score);
  const more = V === 'jamain' ? -1 : 1; // Jamain: on a tie, take more dice (they're all rolled again anyway)
  return opts.sort((a, b) => val(b) - val(a) || more * (a.idx.length - b.idx.length))[0] || null;
}

function renderTable(g) {
  if (g.status === 'finished') return renderFinished(g);
  const t = g.turn;
  const cur = g.players[g.current];
  const mine = controls(cur);
  const multiLocal = g.players.filter(controls).length > 1;
  const who = mine ? (multiLocal ? `${esc(cur.name)}, your turn!` : 'Your turn!') : `${cur.cpu ? '🤖 ' : ''}${esc(cur.name)}'s turn`;
  const pending = g.pendingWinner !== null ? g.players[g.pendingWinner] : null;
  const V = g.options.variant || 'classic';
  const jam = V === 'jamain';
  const N = g.options.dice || 5;

  // dice area
  let diceHtml = '';
  let caption = '';
  if (S.selKey !== String(g.lastRoll?.id)) {
    S.selKey = String(g.lastRoll?.id);
    // Jamain: every roll uses all the dice, so the scoring dice are picked for you
    const b = mine && jam && t.phase === 'choose' ? bestPick(g) : null;
    S.sel = new Set(b ? b.idx : []);
  }
  if (S.rolling) {
    diceHtml = S.rollFaces.map((v) => dieHtml(v, 'rolling')).join('');
  } else if (t.phase === 'choose') {
    const can = new Set(E.allSelections(t.roll, V).flatMap((s) => s.idx));
    diceHtml = t.roll.map((v, i) => {
      const cls = [S.justLanded ? 'land' : '', mine && S.sel.has(i) ? 'sel' : '', can.has(i) ? 'can' : 'dead'].join(' ');
      return dieHtml(v, cls, mine ? `data-i="${i}" role="button" aria-label="die showing ${v}"` : '');
    }).join('');
  } else if (g.lastRoll?.bust) {
    diceHtml = g.lastRoll.dice.map((v) => dieHtml(v, (S.justLanded ? 'land ' : '') + 'dead')).join('');
    caption = `<div class="hint">${esc(g.players[g.lastRoll.player].name)}'s last roll — no score</div>`;
  } else {
    caption = `<div class="hint">${mine ? 'Tap a button below to roll' : 'Waiting for the roll…'}</div>`;
  }

  // preview line
  let preview = '';
  let pv = null;
  if (mine && t.phase === 'choose' && !S.rolling) {
    if (!S.sel.size) preview = `<div class="preview">👆 Tap the dice you want to keep</div>`;
    else {
      pv = E.previewKeep(g, [...S.sel]);
      if (!pv.score) preview = `<div class="preview bad">Those dice don't score together</div>`;
      else if (pv.over) preview = `<div class="preview bad">That would go over 5,000</div>`;
      else if (pv.forfeit) preview = `<div class="preview bad">That would go over 5,000 — you'd lose the turn</div>`;
      else if (pv.win) preview = `<div class="preview">🏆 That makes exactly 5,000 — you win!</div>`;
      else if (jam && pv.recordedNow) preview = `<div class="preview">+${fmt(pv.recordedNow)} saved to your score now${pv.waitingAdd ? ` · +${fmt(pv.waitingAdd)} waiting` : ''}${pv.hot ? ' 🔥' : ''}</div>`;
      else preview = `<div class="preview">+${fmt(pv.score)} → ${fmt(t.points + (pv.waitingAdd ?? pv.score))} this turn${pv.hot ? ' 🔥' : ''}</div>`;
    }
  }

  // actions
  let actions = '';
  const dis = S.busy || S.rolling ? 'disabled' : '';
  if (mine && !S.rolling) {
    if (t.phase === 'start') {
      const o = g.offer;
      if (o && cur.entered && cur.score + o.points <= E.TARGET) {
        actions += `<button class="btn gold" id="take" ${dis}>Take over ${esc(o.name)}'s ${fmt(o.points)}<span class="sub">and roll the ${o.diceLeft} leftover ${o.diceLeft === 1 ? 'die' : 'dice'}</span></button>`;
        actions += `<button class="btn" id="roll" ${dis}>🎲 Roll 5 fresh dice</button>`;
      } else actions += `<button class="btn" id="roll" ${dis}>🎲 Roll ${t.diceLeft} dice</button>`;
    } else if (t.phase === 'choose') {
      const ok = pv && pv.score && !pv.over && !pv.forfeit;
      if (ok && pv.win) {
        actions += `<button class="btn gold" id="keeproll" ${dis}>🏆 Keep these dice and win!</button>`;
      } else {
        const left = ok ? pv.left : null;
        actions += `<button class="btn" id="keeproll" ${ok && !dis ? '' : 'disabled'}>${jam ? (ok ? `🎲 Keep +${fmt(pv.score)} & roll all ${N} again` : `Roll all ${N} again`) : ok ? (pv.hot ? `🔥 Keep & roll all ${N} again` : `Keep & roll ${left} ${left === 1 ? 'die' : 'dice'}`) : 'Keep & roll again'}</button>`;
        const canStop = ok && pv.bank.ok;
        if (!cur.entered && !canStop) {
          // not on the board yet: no stopping until this turn reaches 500
          actions += `<div class="why">Keep rolling until you reach ${E.ENTRY}${jam ? ' (ending in 00)' : ''} — or bust!</div>`;
        } else {
          const stopLabel = canStop && pv.bank.endOnly ? (jam ? '✋ End my turn' : '✋ Keep & end my turn') : !cur.entered ? (jam ? '🎉 Bank & get on the board' : '🎉 Keep & get on the board') : jam ? `✋ Bank +${fmt(pv.score)} & end turn` : '✋ Keep & stop';
          actions += `<button class="btn gold" id="keepstop" ${canStop && !dis ? '' : 'disabled'}>${stopLabel}${canStop ? `<span class="sub">score ${pv.bank.endOnly ? 'stays' : 'becomes'} ${fmt(pv.total)}</span>` : ''}</button>`;
          if (ok && !pv.bank.ok && pv.bank.why) actions += `<div class="why">${esc(pv.bank.why)}</div>`;
        }
      }
      if (!jam) actions += `<button class="btn alt" id="auto" ${dis}>🪄 Pick the best dice for me</button>`;
    } else if (t.phase === 'decide') {
      const b = E.canBank(g);
      actions += `<button class="btn" id="cont" ${dis}>Roll ${t.diceLeft} dice</button>`;
      if (cur.entered || b.ok) {
        actions += `<button class="btn gold" id="bank" ${b.ok && !dis ? '' : 'disabled'}>✋ Stop</button>`;
        if (!b.ok && b.why) actions += `<div class="why">${esc(b.why)}</div>`;
      }
    }
  } else if (!mine) {
    actions = `<p class="muted" style="text-align:center">${cur.cpu ? 'The computer is thinking…' : `Waiting for ${esc(cur.name)}…`}</p>`;
  }

  gv().innerHTML = `
    ${playersStrip(g)}
    ${pending ? `<div class="banner">🏁 <b>${esc(pending.name)}</b> hit 5,000! Finish the round — match it to knock them back.</div>` : ''}
    <div class="felt">
      <div class="turnline">${who}</div>
      <div class="turnpts">${fmt(t.points)}<small>${jam ? 'waiting points' : 'points this turn'}${t.tookOver ? ' (taken over)' : ''}</small></div>
      ${!cur.entered ? `<div class="hint">Needs ${E.ENTRY}${jam ? ' (ending in 00)' : ''} this turn to get on the board</div>` : ''}
      ${jam && t.recorded ? `<div class="hint">+${fmt(t.recorded)} already saved to the score this turn</div>` : ''}
      <div class="kept">${t.kept.map((k) => `<span class="grp">${k.dice.map((v) => dieHtml(v, 'mini')).join('')}<em>+${fmt(k.score)}${k.recorded ? ' ✔' : ''}</em></span>`).join('')}</div>
      <div class="dice">${diceHtml}</div>
      ${caption}
      ${preview}
    </div>
    <div class="actions">${actions}</div>
    <p class="small muted" style="text-align:center">📜 ${esc(E.rulesLabel(g.options))}</p>
    <details class="card"><summary>What happened</summary>
      <ul class="log">${g.log.slice().reverse().map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul>
    </details>`;

  // wire up
  const app = gv();
  app.querySelectorAll('.die[data-i]').forEach((d) => (d.onclick = () => toggleDie(Number(d.dataset.i))));
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on('roll', () => act({ type: 'roll' }));
  on('take', () => act({ type: 'takeover' }));
  on('keeproll', () => act({ type: 'keep', idx: [...S.sel], then: 'roll' }));
  on('keepstop', () => act({ type: 'keep', idx: [...S.sel], then: 'bank' }));
  on('cont', () => act({ type: 'continue' }));
  on('bank', () => act({ type: 'bank' }));
  on('auto', () => {
    const best = bestPick(g);
    if (best) { S.sel = new Set(best.idx); renderGame(); }
    else toast('Every choice would go over 5,000', 'bust');
  });
}

// tapping a die also grabs the rest of its combination
function toggleDie(i) {
  const g = S.game;
  const roll = g.turn.roll;
  const v = roll[i];
  const sameFace = roll.map((x, j) => (x === v ? j : -1)).filter((j) => j >= 0);
  let group = [i];
  if ((g.options.variant || 'classic') === 'jamain') {
    // 2s, 3s, 4s and 6s only score as part of a triple or a 1-2-4
    if (!S.sel.has(i) && ![1, 5].includes(v)) {
      if (sameFace.length >= 3) group = sameFace.slice(0, 3);
      else if ((v === 2 || v === 4) && roll.includes(1) && roll.includes(2) && roll.includes(4)) group = [roll.indexOf(1), roll.indexOf(2), roll.indexOf(4)];
    }
  } else if (E.isStraight(roll)) group = roll.map((_, j) => j);
  else if (sameFace.length >= 3) group = sameFace;
  const turnOn = !S.sel.has(i);
  group.forEach((j) => (turnOn ? S.sel.add(j) : S.sel.delete(j)));
  renderGame();
}

function renderFinished(g) {
  const w = g.players[g.winner];
  const order = g.players.map((p, i) => ({ ...p, i })).sort((a, b) => b.score - a.score);
  const inGame = g.players.some(controls);
  gv().innerHTML = `
    <div class="winner card">
      <div class="big">🏆</div>
      <div><b>${esc(w.name)}</b> wins!</div>
      <div class="small muted">after ${g.round - 1 || 1} rounds</div>
    </div>
    <table class="standings">${order.map((p, k) => `<tr><td>${k + 1}.</td><td>${p.cpu ? '🤖 ' : ''}${esc(p.name)}</td><td class="num">${fmt(p.score)}</td></tr>`).join('')}</table>
    ${g.nextId
      ? `<button class="btn gold" onclick="location.hash='#/g/${esc(g.nextId)}'">▶️ Go to the next game</button>`
      : inGame ? `<button class="btn gold" id="again">🔁 Play again (same players)</button>` : ''}
    <a class="btn alt" href="#/">🏠 Back to start</a>
    <a class="btn alt" href="#/stats">📊 See the stats</a>`;
  const again = document.getElementById('again');
  if (again) again.onclick = guard(async () => {
    const ng = await call('rematch', { id: g.id, player: me });
    if (ng.status === 'lobby' && ng.hostId === me.id && ng.players.every((p) => p.cpu || controls(p))) await call('start', { id: ng.id, player: me });
    go('/g/' + ng.id);
  });
}

// ---------- table chat ----------
const QUICK = ['Nice roll! 🎉', 'Ouch! 😬', 'Your turn! 🎲', 'Good game 👏', 'Be right back ⏳'];

function updateChat(g) {
  if (mode !== 'online' || !g || !g.players.some(controls)) {
    document.getElementById('chatdock')?.remove();
    return;
  }
  let dock = document.getElementById('chatdock');
  if (!dock) {
    dock = document.createElement('div');
    dock.id = 'chatdock';
    dock.innerHTML = `
      <button id="chatbtn" class="chatbtn" aria-label="Open chat">💬 Chat<span id="chatbadge" class="badge" hidden></span></button>
      <div id="chatpeek" class="chatpeek" hidden></div>
      <div id="chatpanel" class="chatpanel" hidden>
        <div class="chathead"><b>💬 Table chat</b><button id="chatclose" class="chip">Close ✕</button></div>
        <div id="chatlist" class="chatlist"></div>
        <div class="chatquick">${QUICK.map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
        <form id="chatform" class="chatform"><input id="chatin" type="text" maxlength="200" placeholder="Type a message…" autocomplete="off" enterkeyhint="send"><button class="btn" type="submit">Send</button></form>
      </div>`;
    document.body.appendChild(dock);
    const panel = dock.querySelector('#chatpanel');
    const open = (on) => {
      S.chatOpen = on;
      panel.hidden = !on;
      dock.querySelector('#chatbtn').hidden = on;
      dock.querySelector('#chatpeek').hidden = true;
      if (on) updateChat(S.game);
    };
    dock.querySelector('#chatbtn').onclick = () => open(true);
    dock.querySelector('#chatpeek').onclick = () => open(true);
    dock.querySelector('#chatclose').onclick = () => open(false);
    const send = guard(async (text) => {
      if (!text.trim()) return;
      const next = await call('chat', { id: S.game.id, player: { id: me.id, name: me.name }, text });
      setGame(next);
    });
    dock.querySelector('#chatform').onsubmit = async (e) => {
      e.preventDefault();
      const inp = dock.querySelector('#chatin');
      const text = inp.value;
      inp.value = '';
      await send(text);
      inp.focus();
    };
    dock.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => send(b.dataset.q)));
    open(!!S.chatOpen);
  }
  const msgs = g.chat || [];
  const lastN = msgs.at(-1)?.n || 0;
  const list = dock.querySelector('#chatlist');
  if (S.chatOpen) {
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.innerHTML = msgs.length
      ? msgs.map((m) => `<div class="msg ${m.pid === me.id ? 'me' : ''}"><b>${esc(m.from)}</b>${esc(m.text)}</div>`).join('')
      : `<p class="muted small" style="text-align:center">No messages yet. Say hi! 👋</p>`;
    if (atBottom || lastN !== S.chatLast) list.scrollTop = list.scrollHeight;
    S.chatSeen = lastN;
  } else if (lastN > (S.chatLast || 0)) {
    const fresh = msgs.filter((m) => m.n > (S.chatLast || 0) && m.pid !== me.id);
    if (fresh.length) {
      const m = fresh.at(-1);
      const peek = dock.querySelector('#chatpeek');
      peek.innerHTML = `<b>${esc(m.from)}:</b> ${esc(m.text)}`;
      peek.hidden = false;
      clearTimeout(S.peekTimer);
      S.peekTimer = setTimeout(() => (peek.hidden = true), 5000);
    }
  }
  S.chatLast = lastN;
  const unread = S.chatOpen ? 0 : msgs.filter((m) => m.n > (S.chatSeen || 0) && m.pid !== me.id).length;
  const badge = dock.querySelector('#chatbadge');
  badge.hidden = !unread;
  badge.textContent = unread;
}

// ---------- scoreboard ----------
async function viewScores() {
  app.innerHTML = `<h1>Scoreboard 🏆</h1><p class="muted">Loading…</p>`;
  let data;
  try { data = await call('board'); } catch (e) { app.innerHTML += `<div class="banner err">${esc(e.message)}</div>`; return; }
  const stats = data.stats.filter(Boolean).sort((a, b) => b.wins - a.wins || pct(b.wins, b.games) - pct(a.wins, a.games));
  const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  app.innerHTML = `
    <h1>Scoreboard 🏆</h1>
    ${!stats.length ? '<p class="muted">No finished games yet. Go play one!</p>' : `
    <h2>Most wins</h2>
    <table class="standings">
      <tr><td></td><td class="small muted">Player</td><td class="num small muted">Wins</td><td class="num small muted">Games</td></tr>
      ${stats.map((s, i) => `<tr><td>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1 + '.'}</td><td>${s.cpu ? '🤖 ' : ''}${esc(s.name)}</td><td class="num">${s.wins}</td><td class="num">${s.games}</td></tr>`).join('')}
    </table>`}
    ${data.results.length ? `<h2>Recent games</h2>` : ''}
    ${data.results.map((r) => `
      <div class="card">
        <div class="small muted">${when(r.at)}</div>
        <div style="font-size:1.15rem">🏆 <b>${esc(r.winner)}</b></div>
        <div class="small">${r.players.slice().sort((a, b) => b.score - a.score).map((p) => `${esc(p.name)} <b>${fmt(p.score)}</b>`).join(' · ')}</div>
      </div>`).join('')}`;
}

// ---------- stats ----------
let statsPick = null;
async function viewStats() {
  app.innerHTML = `<h1>Stats 📊</h1><p class="muted">Loading…</p>`;
  let data;
  try { data = await call('board'); } catch (e) { app.innerHTML += `<div class="banner err">${esc(e.message)}</div>`; return; }
  const list = data.stats.filter(Boolean).sort((a, b) => a.cpu - b.cpu || b.games - a.games);
  if (!list.length) { app.innerHTML = `<h1>Stats 📊</h1><p class="muted">Stats show up after your first finished game.</p>`; return; }
  if (!statsPick || !list.some((s) => s.name === statsPick)) statsPick = (list.find((s) => s.name.toLowerCase() === me.name.toLowerCase()) || list[0]).name;
  const s = list.find((x) => x.name === statsPick);

  const style = (x) => {
    if (!x.banks) return { label: '—', avg: 0 };
    const avg = x.bankPoints / x.banks;
    return { avg, label: avg < 500 ? '🐢 Careful' : avg < 1000 ? '⚖️ Balanced' : '🔥 Daring' };
  };
  const st = style(s);
  const BUCKETS = ['< 300', '300–599', '600–999', '1,000+'];
  const rr = s.riskRoll || [[0, 0], [0, 0], [0, 0], [0, 0]];
  const sa = s.stopAt || [0, 0, 0, 0];
  const pushRows = BUCKETS.map((label, k) => {
    const [tries, busts] = rr[k];
    return `<div class="hbar"><span>${label}</span><div class="track"><div class="fill warm" style="width:${pct(busts, tries)}%"></div></div><span class="v">${tries ? pct(busts, tries) + '%' : '—'}</span></div>`;
  }).join('');
  const stops = sa.reduce((a, n) => a + n, 0);
  const stopRows = BUCKETS.map((label, k) => `<div class="hbar"><span>${label}</span><div class="track"><div class="fill" style="width:${pct(sa[k], stops)}%"></div></div><span class="v">${sa[k]}</span></div>`).join('');

  app.innerHTML = `
    <h1>Stats 📊</h1>
    <div class="chips">${list.map((x) => `<button class="chip ${x.name === statsPick ? 'on' : ''}" data-p="${esc(x.name)}">${x.cpu ? '🤖 ' : ''}${esc(x.name)}</button>`).join('')}</div>
    <div class="card">
      <h2 style="margin-top:.2rem">${esc(s.name)} <span class="small muted">· ${st.label}</span></h2>
      <div class="kpis">
        <div class="kpi"><b>${s.wins} / ${s.games}</b><span>wins / games (${pct(s.wins, s.games)}%)</span></div>
        <div class="kpi"><b>${fmt(s.banks ? Math.round(s.bankPoints / s.banks) : 0)}</b><span>average points when stopping</span></div>
        <div class="kpi"><b>${fmt(s.bestTurn)}</b><span>best single turn</span></div>
        <div class="kpi"><b>${pct(s.busts, s.turns)}%</b><span>turns that went bust</span></div>
        <div class="kpi"><b>${s.hotDice}</b><span>times all 5 dice scored 🔥 (Classic)</span></div>
        <div class="kpi"><b>${s.takeovers} / ${s.offers}</b><span>scores taken over / chances</span></div>
        <div class="kpi"><b>${s.tiesDealt}</b><span>deadly ties dealt ☠️</span></div>
        <div class="kpi"><b>${s.setbacks}</b><span>knocked back by 2 crosses</span></div>
        <div class="kpi"><b>${s.strikes || 0}</b><span>1-2-4s rolled 💥 (Jamain)</span></div>
        <div class="kpi"><b>${s.struck || 0}</b><span>scores lost to a 1-2-4</span></div>
      </div>
    </div>
    <div class="card">
      <h3 style="margin-top:.2rem">Pushing your luck</h3>
      <p class="small muted">When ${esc(s.name)} chose to roll again, how often it went bust — by how many points were at risk.</p>
      ${pushRows}
    </div>
    <div class="card">
      <h3 style="margin-top:.2rem">When they decide to stop</h3>
      <p class="small muted">How many points ${esc(s.name)} had this turn each time they chose to stop.</p>
      ${stopRows}
    </div>
    <h2>Everyone</h2>
    <table class="standings">
      <tr><td class="small muted">Player</td><td class="num small muted">Avg stop</td><td class="num small muted">Bust</td><td class="small muted">Style</td></tr>
      ${list.map((x) => `<tr><td>${x.cpu ? '🤖 ' : ''}${esc(x.name)}</td><td class="num">${fmt(x.banks ? Math.round(x.bankPoints / x.banks) : 0)}</td><td class="num">${pct(x.busts, x.turns)}%</td><td class="small">${style(x).label}</td></tr>`).join('')}
    </table>`;
  app.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => { statsPick = b.dataset.p; viewStats(); }));
}

// ---------- rules ----------
function viewRules() {
  app.innerHTML = `
    <div class="rules">
      <h1>How to play 📖</h1>
      <p>Be the first to reach <b>exactly 5,000</b> points. Pick <b>Classic</b> or <b>Jamain rules</b> when you start a game.</p>
      <div class="chips"><a class="chip" href="#/rules" onclick="document.getElementById('classic').scrollIntoView();return false">Classic</a><a class="chip" href="#/rules" onclick="document.getElementById('jamain').scrollIntoView();return false">Jamain rules</a></div>
      <h2 id="classic">Classic rules (5 dice)</h2>
      <h2>What scores</h2>
      <table>
        <tr><th>Dice</th><th>Points</th></tr>
        <tr><td>Each single 1</td><td>100</td></tr>
        <tr><td>Each single 5</td><td>50</td></tr>
        <tr><td>Three 1s</td><td>1,000</td></tr>
        <tr><td>Three 2s / 3s / 4s / 5s / 6s</td><td>200 / 300 / 400 / 500 / 600</td></tr>
        <tr><td>Four of a kind</td><td>double the three</td></tr>
        <tr><td>Five of a kind</td><td>triple the three</td></tr>
        <tr><td>Four 1s</td><td>2,000</td></tr>
        <tr><td>Five 1s in one roll</td><td><b>You win instantly!</b></td></tr>
        <tr><td>Straight 1-2-3-4-5 or 2-3-4-5-6</td><td>500</td></tr>
      </table>
      <p class="small muted">Combinations only count inside one roll and can't be split up.</p>
      <h2>Your turn</h2>
      <ol>
        <li>Roll the dice.</li>
        <li>Tap the scoring dice you want to keep (at least one).</li>
        <li><b>Keep &amp; stop</b> to add the points to your score — or <b>keep &amp; roll</b> the leftover dice for more.</li>
        <li>If a roll scores nothing, you lose this turn's points. 😬</li>
        <li>If all 5 dice score, you roll all 5 again! 🔥</li>
      </ol>
      <h2>Special rules</h2>
      <ul>
        <li><b>Getting on the board:</b> you need at least 500 in one turn before your first score counts.</li>
        <li><b>Crosses:</b> a turn with no score gives you a ✕. Two ✕ in a row and your last score is wiped — you go back to your previous score.</li>
        <li><b>Taking over:</b> when the player before you stops, you can take over their points and roll their leftover dice.</li>
        <li><b>Deadly tie ☠️:</b> if you land on the exact score another player has, theirs is crossed out and they drop back.</li>
        <li><b>Over 5,000</b> counts as a bust.</li>
        <li><b>The end:</b> when someone hits exactly 5,000 the round is finished so everyone gets the same number of turns. Match their 5,000 and you knock them back!</li>
        <li><b>Rule of 50</b> (optional): you can't stop on a score ending in 50.</li>
      </ul>
      <h2 id="jamain">Jamain rules (3, 4 or 5 dice)</h2>
      <p>When you start a Jamain game, pick <b>3, 4 or 5 dice</b>. Every roll in that game uses that many dice. Fewer dice means fewer chances to score on each roll, so busts come more often.</p>
      <table>
        <tr><th>Dice</th><th>Points</th></tr>
        <tr><td>Each single 1</td><td>100</td></tr>
        <tr><td>Each single 5</td><td>50</td></tr>
        <tr><td>Three 1s</td><td>700</td></tr>
        <tr><td>Three 2s / 3s / 4s / 5s / 6s</td><td>200 / 300 / 400 / 500 / 600</td></tr>
        <tr><td>1-2-4</td><td>1,000 💥</td></tr>
      </table>
      <ul>
        <li><b>Getting on the board:</b> your first score must be at least 500 and end in 00. Until then, triples just add to your waiting points.</li>
        <li><b>After you're on the board:</b> a triple is saved to your score right away as a new score line, and you keep rolling.</li>
        <li><b>1-2-4 💥:</b> 1,000 points saved right away, and every other player loses their latest score line (they drop back to the one before, or to zero). You keep rolling. If someone loses their first score, they need 500 again to get back on. If a 1-2-4 would take you over 5,000, everyone else still loses their latest score, but you get none of the points and your turn is over.</li>
        <li><b>Stopping:</b> you can only stop when your score would end in 00 — never on a 50.</li>
        <li><b>Bust:</b> a roll with no 1, no 5, no triple and no 1-2-4 loses your waiting points. Points already saved stay.</li>
        <li><b>End exactly on 5,000:</b> if a roll can only take you over 5,000, your turn is over and you lose your waiting points. Points already saved stay. Hit exactly 5,000 to win right away.</li>
        <li><b>Every roll uses all the dice:</b> after a roll, the scoring dice are picked for you. Bank your points (when allowed) and end your turn, or roll all the dice again.</li>
      </ul>
      <p class="small muted">Classic rules based on <a href="https://5000.joris.re/en" target="_blank" rel="noopener">5000.joris.re</a>.</p>
    </div>`;
}

// ---------- start ----------
(async () => {
  app.innerHTML = `<p class="muted">Loading…</p>`;
  await detectBackend();
  route();
})();
