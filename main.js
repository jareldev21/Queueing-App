import { uid, filterMatches, computeRankings, validateMatch, splitTeams, POINTS } from './logic.js';
import { createStore, EMPTY } from './store.js';

// ---------- state & storage ----------
const store = await createStore();
let state = structuredClone(EMPTY);
const ui = { tab: 'dashboard', period: 'session', sessionId: null, split: 0, error: {}, syncError: store.startupError ?? '', force: false };
const isOrg = () => store.auth.isOrganizer();

// Applies a change to a copy of the state, shows it straight away and saves the difference.
function commit(fn) {
  const prev = state;
  const next = structuredClone(state);
  fn(next);
  state = next;
  ui.force = true;
  store.persist(prev, next)
    .then(() => { if (ui.syncError && !store.startupError) { ui.syncError = ''; render(); } })
    .catch((e) => {
      console.error(e);
      ui.syncError = e?.code === 'permission-denied'
        ? 'Not allowed: sign in as the organizer to do that.'
        : 'Could not save. Check your connection and try again.';
      render();
    });
  render();
}

// ---------- helpers ----------
const activeSession = () => state.sessions.find((s) => !s.endedAt) ?? null;
const nameOf = (id) => state.players.find((p) => p.id === id)?.name ?? 'Unknown';
const pair = (ids) => ids.map(nameOf).join(' & ');
const inPlay = (id) => state.active.some((m) => [...m.teamA, ...m.teamB].includes(id));
const fmtTime = (ts) => new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const fmtDate = (ts) => new Date(ts).toLocaleDateString([], { dateStyle: 'medium' });

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const card = (title, ...kids) => h('section', { class: 'card' }, title && h('h2', null, title), ...kids);
const err = (key) => h('p', { class: 'error', role: 'alert' }, ui.error[key] ?? '');
const setError = (key, msg) => { ui.error = { [key]: msg }; render(); };

function playerSelect(id, selected, exclude = []) {
  return h(
    'select',
    { id, 'aria-label': id },
    h('option', { value: '' }, '— player —'),
    state.players
      .filter((p) => !exclude.includes(p.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => h('option', { value: p.id, selected: p.id === selected }, p.name))
  );
}

// In-page confirm dialog (the browser's built-in popup is blocked in some embedded viewers).
function askConfirm(message) {
  return new Promise((resolve) => {
    const done = (v) => { overlay.remove(); resolve(v); };
    const overlay = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'modal' }, h('p', null, message),
        h('div', { class: 'row' },
          h('button', { class: 'primary', onclick: () => done(true) }, 'Confirm'),
          h('button', { onclick: () => done(false) }, 'Cancel'))));
    document.body.append(overlay);
  });
}

function registerPlayer(rawName) {
  const name = rawName.trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Enter a name.' };
  if (name.length > 40) return { error: 'Name is too long (40 characters max).' };
  if (state.players.some((p) => p.name.toLowerCase() === name.toLowerCase()))
    return { error: `"${name}" is already registered.` };
  const player = { id: uid(), name, createdAt: Date.now() };
  commit((s) => s.players.push(player));
  return { player };
}

function recordMatch({ teamA, teamB, scoreA, scoreB, winner }) {
  const v = validateMatch({ teamA, teamB, scoreA, scoreB, winner });
  if (v.error) return v;
  commit((s) => {
    s.matches.push({
      id: uid(),
      ts: Date.now(),
      sessionId: activeSession()?.id ?? null,
      teamA, teamB,
      scoreA: v.scoreA, scoreB: v.scoreB,
      winner: v.winner,
    });
  });
  return v;
}

// ---------- views ----------
function registerCard(errKey) {
  const nameInput = h('input', { id: 'reg-name', placeholder: 'Your name', 'aria-label': 'Your name', maxlength: 40 });
  return card('Register as a player',
    h('form', { class: 'row', onsubmit: (e) => {
        e.preventDefault();
        const r = registerPlayer(nameInput.value);
        if (r.error) setError(errKey, r.error); else ui.error = {};
      } }, nameInput, h('button', { class: 'primary', type: 'submit' }, 'Register')),
    err(errKey));
}

// What everyone except the organizer sees: live queue and courts, plus self-registration.
function publicQueueView() {
  const session = activeSession();
  return [
    card(null, session
      ? h('div', null, h('strong', null, session.name), h('div', { class: 'muted' }, `Started ${fmtTime(session.startedAt)}`))
      : h('p', { class: 'empty' }, 'No session is running right now.')),
    registerCard('pubreg'),
    state.active.length ? card('On court', h('div', { class: 'history' }, state.active.map((m) => courtCard(m, true)))) : null,
    card(`Waiting (${state.queue.length})`,
      state.queue.length
        ? h('ol', { class: 'queue' }, state.queue.map((id, i) =>
            h('li', { class: i < 4 ? 'next' : '' }, h('span', { class: 'pos' }, i + 1), h('span', { class: 'name' }, nameOf(id)))))
        : h('p', { class: 'empty' }, 'Nobody is waiting.')),
  ].filter(Boolean);
}

function queueView() {
  if (!isOrg()) return publicQueueView();
  const session = activeSession();
  const nodes = [];

  // Session bar
  if (session) {
    nodes.push(
      card(null, h('div', { class: 'row between' },
        h('div', null, h('strong', null, session.name), h('div', { class: 'muted' }, `Started ${fmtTime(session.startedAt)}`)),
        h('button', {
          class: 'danger',
          onclick: async () => {
            if (!(await askConfirm('End this session? The queue is cleared and unfinished games are cancelled.'))) return;
            commit((s) => {
              s.sessions.find((x) => x.id === session.id).endedAt = Date.now();
              s.queue = []; s.active = [];
            });
          },
        }, 'End session')))
    );
  } else {
    const input = h('input', { id: 'session-name', value: `Queue ${fmtDate(Date.now())}`, 'aria-label': 'Session name' });
    nodes.push(card('Start a queueing session',
      h('p', { class: 'muted' }, 'A session is one night of queueing. Each session gets its own ranking.'),
      h('div', { class: 'row' }, input,
        h('button', { class: 'primary', onclick: () => {
          const name = input.value.trim() || `Queue ${fmtDate(Date.now())}`;
          const s = { id: uid(), name, startedAt: Date.now(), endedAt: null };
          ui.sessionId = s.id;
          commit((st) => st.sessions.push(s));
        } }, 'Start session'))));
    return nodes;
  }

  // Add players
  const waiting = new Set(state.queue);
  const available = state.players.filter((p) => !waiting.has(p.id) && !inPlay(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  const nameInput = h('input', { id: 'quick-name', placeholder: 'New player name', 'aria-label': 'New player name', maxlength: 40 });
  nodes.push(card('Join the queue',
    available.length
      ? h('div', { class: 'chips' }, available.map((p) =>
          h('button', { class: 'chip', onclick: () => commit((s) => s.queue.push(p.id)) }, `+ ${p.name}`)))
      : h('p', { class: 'empty' }, state.players.length ? 'Everyone is already queued or playing.' : 'No players registered yet.'),
    h('form', { class: 'row', style: 'margin-top:12px', onsubmit: (e) => {
        e.preventDefault();
        const r = registerPlayer(nameInput.value);
        if (r.error) return setError('quick', r.error);
        ui.error = {};
        commit((s) => s.queue.push(r.player.id));
      } },
      nameInput, h('button', { class: 'primary', type: 'submit' }, 'Register & join')),
    err('quick')));

  // Courts in play
  if (state.active.length) {
    nodes.push(card('On court', h('div', { class: 'history' }, state.active.map(courtCard))));
  }

  // Queue
  const next4 = state.queue.slice(0, 4);
  const startBtn = h('button', {
    class: 'primary', disabled: next4.length < 4,
    onclick: () => {
      const [teamA, teamB] = splitTeams(next4, ui.split);
      commit((s) => {
        s.active.push({ id: uid(), teamA, teamB, startedAt: Date.now() });
        s.queue = s.queue.slice(4);
      });
    },
  }, 'Start match with next 4');
  const preview = next4.length === 4 && (() => {
    const [a, b] = splitTeams(next4, ui.split);
    return h('div', { class: 'vs' },
      h('div', { class: 'team a' }, pair(a)), h('span', { class: 'muted' }, 'vs'), h('div', { class: 'team b' }, pair(b)));
  })();

  nodes.push(card(`Waiting (${state.queue.length})`,
    state.queue.length
      ? h('ol', { class: 'queue' }, state.queue.map((id, i) =>
          h('li', { class: i < 4 ? 'next' : '' },
            h('span', { class: 'pos' }, i + 1),
            h('span', { class: 'name' }, nameOf(id)),
            i > 0 && h('button', { class: 'small', title: 'Move up', 'aria-label': `Move ${nameOf(id)} up`, onclick: () => commit((s) => {
              [s.queue[i - 1], s.queue[i]] = [s.queue[i], s.queue[i - 1]];
            }) }, '↑'),
            h('button', { class: 'small danger', 'aria-label': `Remove ${nameOf(id)}`, onclick: () => commit((s) => { s.queue.splice(i, 1); }) }, 'Leave'))))
      : h('p', { class: 'empty' }, 'Nobody is waiting.'),
    preview && h('div', { style: 'margin-top:12px' }, preview),
    h('div', { class: 'row', style: 'margin-top:12px' }, startBtn,
      next4.length === 4 && h('button', { onclick: () => { ui.split = (ui.split + 1) % 3; render(); } }, 'Change partners')),
    next4.length < 4 && state.queue.length > 0 && h('p', { class: 'muted' }, `Need ${4 - next4.length} more player(s) for doubles.`)));

  return nodes;
}

function courtCard(m, readonly = false) {
  const sa = h('input', { type: 'number', min: 0, inputmode: 'numeric', 'aria-label': 'Team A score', placeholder: 'A' });
  const sb = h('input', { type: 'number', min: 0, inputmode: 'numeric', 'aria-label': 'Team B score', placeholder: 'B' });
  const key = `court-${m.id}`;

  const finish = (winner) => {
    const r = recordMatch({ teamA: m.teamA, teamB: m.teamB, scoreA: sa.value, scoreB: sb.value, winner });
    if (r.error) return setError(key, r.error);
    // Finished players rejoin at the back of the queue, winners first.
    commit((s) => {
      s.active = s.active.filter((x) => x.id !== m.id);
      const [w, l] = r.winner === 'A' ? [m.teamA, m.teamB] : [m.teamB, m.teamA];
      s.queue.push(...w, ...l);
    });
  };

  return h('div', { class: 'court' },
    h('div', { class: 'vs' },
      h('div', { class: 'team a' }, pair(m.teamA), h('small', null, 'Team A')),
      h('span', { class: 'muted' }, 'vs'),
      h('div', { class: 'team b' }, pair(m.teamB), h('small', null, 'Team B'))),
    !readonly && h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Score (optional):'), sa, h('span', null, '–'), sb),
    !readonly && h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: () => finish('A') }, 'Team A won'),
      h('button', { class: 'primary', onclick: () => finish('B') }, 'Team B won'),
      h('button', { class: 'danger', onclick: async () => {
        if (!(await askConfirm('Cancel this game? Players go back to the front of the queue.'))) return;
        commit((s) => { s.active = s.active.filter((x) => x.id !== m.id); s.queue.unshift(...m.teamA, ...m.teamB); });
      } }, 'Cancel game')),
    !readonly && err(key));
}

const PERIOD_LABELS = { session: 'Session', week: 'This week', month: 'This month', all: 'All time' };

function rankingsView() {
  const sessions = [...state.sessions].sort((a, b) => b.startedAt - a.startedAt);
  if (!ui.sessionId || !sessions.some((s) => s.id === ui.sessionId)) ui.sessionId = (activeSession() ?? sessions[0])?.id ?? null;

  const matches = filterMatches(state.matches, { period: ui.period, sessionId: ui.sessionId });
  const rows = computeRankings(state.players, matches);

  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Ranking period' },
    Object.entries(PERIOD_LABELS).map(([k, label]) =>
      h('button', { class: ui.period === k ? 'on' : '', onclick: () => { ui.period = k; render(); } }, label)));

  const sessionPicker = ui.period === 'session' && h('select', { 'aria-label': 'Session', onchange: (e) => { ui.sessionId = e.target.value; render(); } },
    sessions.length ? sessions.map((s) => h('option', { value: s.id, selected: s.id === ui.sessionId }, `${s.name}${s.endedAt ? '' : ' (live)'}`))
      : h('option', null, 'No sessions yet'));

  const medal = (r) => ({ 1: '🥇', 2: '🥈', 3: '🥉' }[r] ?? r);
  const table = rows.length
    ? h('table', null,
        h('thead', null, h('tr', null, ['#', 'Player', 'P', 'W', 'L', 'Win %', 'Pts'].map((t) => h('th', null, t)))),
        h('tbody', null, rows.map((r) =>
          h('tr', { class: r.rank <= 3 ? 'top' : '' },
            h('td', null, medal(r.rank)), h('td', null, r.name), h('td', null, r.played), h('td', null, r.wins),
            h('td', null, r.losses), h('td', null, `${Math.round(r.winRate * 100)}%`), h('td', { class: 'pts' }, r.points)))))
    : h('p', { class: 'empty' }, 'No matches recorded for this period yet.');

  return [card('Rankings',
    h('div', { class: 'row between' }, seg, sessionPicker),
    h('p', { class: 'muted' }, `${POINTS.win} points per win, ${POINTS.loss} per loss. Ties broken by win rate, then point difference. Weeks start Monday.`),
    table)];
}

function matchesView() {
  const sel = (id) => playerSelect(id, null);
  const a1 = sel('a1'), a2 = sel('a2'), b1 = sel('b1'), b2 = sel('b2');
  const sa = h('input', { type: 'number', min: 0, id: 'ma', placeholder: 'A', 'aria-label': 'Team A score' });
  const sb = h('input', { type: 'number', min: 0, id: 'mb', placeholder: 'B', 'aria-label': 'Team B score' });
  const winner = h('select', { id: 'mw', 'aria-label': 'Winner' },
    h('option', { value: '' }, 'Winner…'), h('option', { value: 'A' }, 'Team A'), h('option', { value: 'B' }, 'Team B'));

  const form = h('form', { onsubmit: (e) => {
      e.preventDefault();
      const r = recordMatch({ teamA: [a1.value, a2.value], teamB: [b1.value, b2.value], scoreA: sa.value, scoreB: sb.value, winner: winner.value });
      if (r.error) setError('match', r.error); else ui.error = {};
    } },
    h('div', { class: 'form-grid' },
      h('div', null, h('div', { class: 'muted' }, 'Team A'), a1, a2),
      h('div', null, h('div', { class: 'muted' }, 'Team B'), b1, b2),
      h('div', null, h('div', { class: 'muted' }, 'Result'), h('div', { class: 'row' }, sa, '–', sb), winner)),
    h('p', { class: 'muted' }, 'With scores, the higher score wins. Without scores, pick the winner.'),
    h('button', { class: 'primary', type: 'submit', disabled: state.players.length < 4 }, 'Save match'),
    state.players.length < 4 && h('span', { class: 'muted' }, ' Register at least 4 players first.'),
    err('match'));

  const history = [...state.matches].sort((a, b) => b.ts - a.ts).slice(0, 100);
  const session = (id) => state.sessions.find((s) => s.id === id)?.name;
  return [
    isOrg() && card('Record a match (outside the queue)', form),
    card(`History (${state.matches.length})`,
      history.length
        ? h('div', { class: 'history' }, history.map((m) => {
            const [w, l] = m.winner === 'A' ? [m.teamA, m.teamB] : [m.teamB, m.teamA];
            const score = m.scoreA != null ? (m.winner === 'A' ? `${m.scoreA}–${m.scoreB}` : `${m.scoreB}–${m.scoreA}`) : '';
            return h('div', { class: 'match' },
              h('div', { class: 'win' }, `🏆 ${pair(w)} ${score}`),
              h('div', null, `defeated ${pair(l)}`),
              h('div', { class: 'row between' },
                h('span', { class: 'muted' }, `${fmtTime(m.ts)}${session(m.sessionId) ? ` · ${session(m.sessionId)}` : ''}`),
                isOrg() && h('button', { class: 'small danger', onclick: async () => { if (await askConfirm('Delete this match? Rankings will update.')) commit((s) => { s.matches = s.matches.filter((x) => x.id !== m.id); }); } }, 'Delete')));
          }))
        : h('p', { class: 'empty' }, 'No matches yet.')),
  ].filter(Boolean);
}

function playersView() {
  const input = h('input', { id: 'new-name', placeholder: 'Player name', 'aria-label': 'Player name', maxlength: 40 });
  const played = new Map();
  for (const m of state.matches) for (const id of [...m.teamA, ...m.teamB]) played.set(id, (played.get(id) ?? 0) + 1);

  const importInput = h('input', { type: 'file', accept: 'application/json', style: 'display:none', onchange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.players) || !Array.isArray(data.matches)) throw new Error();
      if (!(await askConfirm('Replace all current data with this backup?'))) return;
      commit((s) => Object.assign(s, structuredClone(EMPTY), data));
    } catch { setError('import', 'That file is not a valid backup.'); }
  } });

  return [
    card('Register a player',
      h('form', { class: 'row', onsubmit: (e) => {
          e.preventDefault();
          const r = registerPlayer(input.value);
          if (r.error) setError('reg', r.error); else ui.error = {};
        } }, input, h('button', { class: 'primary', type: 'submit' }, 'Register')),
      err('reg')),
    card(`Players (${state.players.length})`,
      state.players.length
        ? h('ol', { class: 'queue' }, [...state.players].sort((a, b) => a.name.localeCompare(b.name)).map((p) => {
            const busy = state.queue.includes(p.id) || inPlay(p.id);
            return h('li', null,
              h('span', { class: 'name' }, p.name),
              h('span', { class: 'muted' }, `${played.get(p.id) ?? 0} games`),
              isOrg() && h('button', { class: 'small danger', disabled: busy || played.has(p.id), title: played.has(p.id) ? 'Players with recorded matches cannot be removed' : '',
                onclick: async () => { if (await askConfirm(`Remove ${p.name}?`)) commit((s) => { s.players = s.players.filter((x) => x.id !== p.id); }); } }, 'Remove'));
          }))
        : h('p', { class: 'empty' }, 'No players registered yet.')),
    store.mode === 'local' && card('Backup',
      h('p', { class: 'muted' }, 'Data is saved in this browser only. Export a backup to move it to another device.'),
      h('div', { class: 'row' },
        h('button', { onclick: () => {
          const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
          const a = h('a', { href: url, download: `shuttle-storm-${new Date().toISOString().slice(0, 10)}.json` });
          a.click(); URL.revokeObjectURL(url);
        } }, 'Export backup'),
        h('button', { onclick: async () => {
          try { await navigator.clipboard.writeText(JSON.stringify(state)); setError('import', 'Backup copied to clipboard.'); }
          catch { setError('import', 'Could not copy; use Export instead.'); }
        } }, 'Copy backup'),
        h('button', { onclick: () => importInput.click() }, 'Import backup'), importInput),
      err('import')),
  ].filter(Boolean);
}

// ---------- dashboard ----------
function navigate(tab) {
  ui.tab = tab;
  ui.error = {};
  try { if (location.hash !== `#${tab}`) location.hash = tab; } catch { /* hash not available */ }
  window.scrollTo?.(0, 0);
  render();
}

function dashboardView() {
  const session = activeSession();
  const sessionMatches = session ? state.matches.filter((m) => m.sessionId === session.id).length : 0;
  const top = computeRankings(state.players, state.matches).slice(0, 3);
  const next4 = state.queue.slice(0, 4);
  const [teamA, teamB] = next4.length === 4 ? splitTeams(next4, 0) : [[], []];

  const stat = (value, label) => h('div', { class: 'stat' }, h('div', { class: 'stat-n' }, String(value)), h('div', { class: 'stat-l' }, label));
  const tile = (tab, n, title, line, desc) =>
    h('button', { class: 'tile', onclick: () => navigate(tab), 'aria-label': `Open ${title}` },
      h('span', { class: 'tile-n' }, n), h('span', { class: 'tile-t' }, title),
      h('span', { class: 'tile-line' }, line), h('span', { class: 'muted' }, desc),
      h('span', { class: 'tile-go' }, 'OPEN →'));

  return [
    card(null, h('div', { class: 'hero' },
      h('div', null,
        h('div', { class: 'kicker' }, session ? '● SESSION LIVE' : '○ NO SESSION'),
        h('div', { class: 'big' }, session ? session.name : 'Ready when you are'),
        h('p', { class: 'muted' }, session
          ? `Started ${fmtTime(session.startedAt)}`
          : isOrg() ? 'Start a session to open the queue.' : 'Register now and check back when the organizer opens the queue.')),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => navigate(session || isOrg() ? 'queue' : 'players') },
          session ? 'Go to queue' : isOrg() ? 'Start a session' : 'Register'),
        h('button', { onclick: () => navigate('rankings') }, 'Rankings')))),

    h('div', { class: 'stats' },
      stat(state.players.length, 'PLAYERS'), stat(state.queue.length, 'IN QUEUE'),
      stat(state.active.length, 'ON COURT'), stat(sessionMatches, 'MATCHES TONIGHT')),

    h('div', { class: 'tiles' },
      tile('queue', '01', 'Queue', `${state.queue.length} waiting`, 'See who is up next and run the courts'),
      tile('rankings', '02', 'Rankings', top[0] ? `Leader: ${top[0].name}` : 'No matches yet', 'Session, week, month and all time'),
      tile('matches', '03', 'Matches', `${state.matches.length} recorded`, 'History and manual results'),
      tile('players', '04', 'Players', `${state.players.length} registered`, 'Register and manage players')),

    h('div', { class: 'two' },
      card('Up next',
        next4.length === 4
          ? h('div', { class: 'vs' }, h('div', { class: 'team a' }, pair(teamA)), h('span', { class: 'muted' }, 'vs'), h('div', { class: 'team b' }, pair(teamB)))
          : h('p', { class: 'empty' }, state.queue.length ? `Need ${4 - next4.length} more player(s) for a match.` : 'Nobody is waiting.'),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { onclick: () => navigate('queue') }, 'Open queue'))),
      card('Top players',
        top.length
          ? h('ol', { class: 'queue' }, top.map((r) =>
              h('li', { class: r.rank === 1 ? 'next' : '' }, h('span', { class: 'pos' }, r.rank), h('span', { class: 'name' }, r.name), h('strong', null, `${r.points} ${r.points === 1 ? 'pt' : 'pts'}`))))
          : h('p', { class: 'empty' }, 'Play a match to see the leaders.'),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { onclick: () => navigate('rankings') }, 'Full rankings')))),
  ];
}

// ---------- shell ----------
const TABS = { dashboard: ['Dashboard', dashboardView], queue: ['Queue', queueView], rankings: ['Rankings', rankingsView], matches: ['Matches', matchesView], players: ['Players', playersView] };

function askSignIn() {
  const email = h('input', { type: 'email', placeholder: 'Organizer email', 'aria-label': 'Email', autocomplete: 'username' });
  const pass = h('input', { type: 'password', placeholder: 'Password', 'aria-label': 'Password', autocomplete: 'current-password' });
  const msg = h('p', { class: 'error' });
  const close = () => overlay.remove();
  const overlay = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
    h('form', { class: 'modal', onsubmit: async (e) => {
        e.preventDefault();
        try { await store.auth.signIn(email.value.trim(), pass.value); close(); }
        catch { msg.textContent = 'Sign-in failed. Check the email and password.'; }
      } },
      h('h2', null, 'Organizer sign-in'),
      h('div', { class: 'form-grid' }, email, pass), msg,
      h('div', { class: 'row' }, h('button', { class: 'primary', type: 'submit' }, 'Sign in'),
        h('button', { type: 'button', onclick: close }, 'Cancel'))));
  document.body.append(overlay);
  email.focus();
}

let pending = false;
// Another person's change arrives while you are typing: wait, so their update doesn't wipe your text.
function renderFromRemote() {
  const a = document.activeElement;
  if (!ui.force && a && a.closest?.('#app') && /^(INPUT|SELECT)$/.test(a.tagName) && a.value) { pending = true; return; }
  pending = false;
  render();
}

function render() {
  ui.force = false;
  const orgBtn = store.mode === 'cloud' && h('button', { class: 'orgbtn', onclick: () => (isOrg() ? store.auth.signOut() : askSignIn()) },
    isOrg() ? 'Sign out' : 'Organizer sign-in');
  document.getElementById('tabs').replaceChildren(
    ...Object.entries(TABS).map(([k, [label]]) =>
      h('button', { class: ui.tab === k ? 'on' : '', onclick: () => navigate(k), 'aria-current': ui.tab === k ? 'page' : null }, label)),
    orgBtn || '');
  document.getElementById('app').replaceChildren(
    ...(ui.syncError ? [h('div', { class: 'banner', role: 'alert' }, ui.syncError)] : []),
    ...TABS[ui.tab][1]());
}

store.subscribe((s) => { state = s; renderFromRemote(); }, () => {
  ui.syncError = 'Lost connection to the shared database. Showing the last data received.';
  render();
});
store.auth.onChange(() => render());
// Browser back/forward and shared links: the tab name lives in the address (#queue, #rankings, ...).
function tabFromHash() {
  try {
    const t = location.hash.slice(1);
    if (TABS[t]) ui.tab = t;
  } catch { /* hash not available */ }
}
tabFromHash();
window.addEventListener('hashchange', () => { tabFromHash(); ui.error = {}; render(); });
render();
