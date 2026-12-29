// Pure logic for the badminton queue: no DOM access, so it can be unit tested in Node.

export const POINTS = { win: 3, loss: 1 }; // loss still earns a point for showing up and playing

export const uid = () =>
  Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// Week starts on Monday (local time).
export function startOfWeek(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export function startOfMonth(ts) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

// period: 'session' | 'week' | 'month' | 'all'
export function filterMatches(matches, { period, sessionId = null, now = Date.now() }) {
  if (period === 'session') return matches.filter((m) => m.sessionId === sessionId);
  if (period === 'week') {
    const s = startOfWeek(now);
    return matches.filter((m) => m.ts >= s);
  }
  if (period === 'month') {
    const s = startOfMonth(now);
    return matches.filter((m) => m.ts >= s);
  }
  return matches;
}

const winnersOf = (m) => (m.winner === 'A' ? m.teamA : m.teamB);
const losersOf = (m) => (m.winner === 'A' ? m.teamB : m.teamA);

// Returns ranked rows for players who played at least one match in `matches`.
export function computeRankings(players, matches) {
  const stats = new Map();
  const get = (id) => {
    if (!stats.has(id)) stats.set(id, { id, played: 0, wins: 0, losses: 0, points: 0, diff: 0 });
    return stats.get(id);
  };

  for (const m of matches) {
    const margin =
      Number.isFinite(m.scoreA) && Number.isFinite(m.scoreB) ? Math.abs(m.scoreA - m.scoreB) : 0;
    for (const id of winnersOf(m)) {
      const s = get(id);
      s.played++; s.wins++; s.points += POINTS.win; s.diff += margin;
    }
    for (const id of losersOf(m)) {
      const s = get(id);
      s.played++; s.losses++; s.points += POINTS.loss; s.diff -= margin;
    }
  }

  const nameOf = new Map(players.map((p) => [p.id, p.name]));
  const rows = [...stats.values()].map((s) => ({
    ...s,
    name: nameOf.get(s.id) ?? 'Unknown',
    winRate: s.played ? s.wins / s.played : 0,
  }));

  rows.sort(
    (a, b) =>
      b.points - a.points ||
      b.winRate - a.winRate ||
      b.diff - a.diff ||
      a.name.localeCompare(b.name)
  );

  // Players level on points, win rate and point difference share a rank.
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    const tied = prev && prev.points === r.points && prev.winRate === r.winRate && prev.diff === r.diff;
    r.rank = tied ? prev.rank : i + 1;
  });
  return rows;
}

// Checks a match and works out the winner. Scores are optional.
export function validateMatch({ teamA, teamB, scoreA, scoreB, winner }) {
  const all = [...teamA, ...teamB];
  if (all.length !== 4 || all.some((id) => !id)) return { error: 'Pick two players for each team.' };
  if (new Set(all).size !== 4) return { error: 'A player can only appear once in a match.' };

  const hasA = scoreA !== null && scoreA !== undefined && scoreA !== '';
  const hasB = scoreB !== null && scoreB !== undefined && scoreB !== '';
  if (hasA !== hasB) return { error: 'Enter both scores or leave both empty.' };

  if (hasA) {
    const a = Number(scoreA), b = Number(scoreB);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0)
      return { error: 'Scores must be whole numbers, 0 or more.' };
    if (a === b) return { error: 'Badminton matches cannot end in a tie.' };
    return { winner: a > b ? 'A' : 'B', scoreA: a, scoreB: b };
  }
  if (winner !== 'A' && winner !== 'B') return { error: 'Choose which team won.' };
  return { winner, scoreA: null, scoreB: null };
}

// Splits four queued players into two pairs. mode 0: 1&2 v 3&4, 1: 1&3 v 2&4, 2: 1&4 v 2&3.
export function splitTeams(four, mode = 0) {
  const [a, b, c, d] = four;
  return [
    [[a, b], [c, d]],
    [[a, c], [b, d]],
    [[a, d], [b, c]],
  ][mode % 3];
}

// ---- Syncing helpers ----

// JSON with sorted keys, so objects compare equal whatever order a database returns their fields in.
export function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

// Works out which documents to write or delete to turn state `prev` into state `next`.
// players, matches and sessions are one document per item; queue + active games share live/current.
export function diffState(prev, next) {
  const sets = [];
  const deletes = [];
  for (const col of ['players', 'matches', 'sessions']) {
    const before = new Map(prev[col].map((x) => [x.id, stable(x)]));
    const keep = new Set();
    for (const x of next[col]) {
      keep.add(x.id);
      if (before.get(x.id) !== stable(x)) sets.push({ path: `${col}/${x.id}`, data: x });
    }
    for (const id of before.keys()) if (!keep.has(id)) deletes.push(`${col}/${id}`);
  }
  const live = (s) => ({ queue: s.queue, active: s.active });
  if (stable(live(prev)) !== stable(live(next))) sets.push({ path: 'live/current', data: live(next) });
  return { sets, deletes };
}
