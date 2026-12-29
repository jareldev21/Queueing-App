import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRankings, filterMatches, validateMatch, splitTeams, startOfWeek, startOfMonth } from './logic.js';

const players = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id.toUpperCase() }));
const m = (ts, teamA, teamB, winner, scoreA = null, scoreB = null, sessionId = 's1') => ({ id: String(ts), ts, sessionId, teamA, teamB, winner, scoreA, scoreB });

test('rankings: points, win rate, shared rank', () => {
  const rows = computeRankings(players, [
    m(1, ['a', 'b'], ['c', 'd'], 'A', 21, 15),
    m(2, ['a', 'c'], ['b', 'd'], 'B', 10, 21),
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by.b.points, 6); assert.equal(by.b.wins, 2);
  assert.equal(by.a.points, 4); assert.equal(by.a.losses, 1);
  assert.equal(by.d.points, 4); assert.equal(by.d.wins, 1);
  assert.equal(rows[0].id, 'b'); assert.equal(rows[0].rank, 1);
  assert.equal(by.e, undefined); // never played
  assert.equal(by.c.points, 2);
});

test('period filters', () => {
  const now = new Date(2026, 11, 28, 14).getTime(); // Mon 28 Dec 2026
  const ms = [
    m(new Date(2026, 11, 28, 9).getTime(), [], [], 'A', null, null, 's2'),   // today
    m(new Date(2026, 11, 27, 9).getTime(), [], [], 'A', null, null, 's1'),   // Sunday: previous week, same month
    m(new Date(2026, 10, 30, 9).getTime(), [], [], 'A', null, null, 's1'),   // last month
  ];
  assert.equal(filterMatches(ms, { period: 'week', now }).length, 1);
  assert.equal(filterMatches(ms, { period: 'month', now }).length, 2);
  assert.equal(filterMatches(ms, { period: 'all', now }).length, 3);
  assert.equal(filterMatches(ms, { period: 'session', sessionId: 's1' }).length, 2);
  assert.equal(new Date(startOfWeek(now)).getDay(), 1);
  assert.equal(new Date(startOfMonth(now)).getDate(), 1);
});

test('validation', () => {
  assert.ok(validateMatch({ teamA: ['a', 'a'], teamB: ['c', 'd'], winner: 'A' }).error);
  assert.ok(validateMatch({ teamA: ['a', 'b'], teamB: ['c', ''], winner: 'A' }).error);
  assert.ok(validateMatch({ teamA: ['a', 'b'], teamB: ['c', 'd'], scoreA: 21, scoreB: 21 }).error);
  assert.ok(validateMatch({ teamA: ['a', 'b'], teamB: ['c', 'd'], scoreA: 21, scoreB: '' }).error);
  assert.ok(validateMatch({ teamA: ['a', 'b'], teamB: ['c', 'd'], scoreA: 1.5, scoreB: 3 }).error);
  assert.ok(validateMatch({ teamA: ['a', 'b'], teamB: ['c', 'd'], scoreA: '', scoreB: '', winner: '' }).error);
  assert.equal(validateMatch({ teamA: ['a', 'b'], teamB: ['c', 'd'], scoreA: '18', scoreB: '21' }).winner, 'B');
  assert.equal(validateMatch({ teamA: ['a', 'b'], teamB: ['c', 'd'], scoreA: '', scoreB: '', winner: 'A' }).winner, 'A');
});

test('team splits', () => {
  assert.deepEqual(splitTeams([1, 2, 3, 4], 0), [[1, 2], [3, 4]]);
  assert.deepEqual(splitTeams([1, 2, 3, 4], 1), [[1, 3], [2, 4]]);
  assert.deepEqual(splitTeams([1, 2, 3, 4], 5), [[1, 4], [2, 3]]);
});

import { diffState, stable } from './logic.js';
test('diffState only writes what changed, ignoring key order', () => {
  const base = { players: [{ id: 'p1', name: 'A', createdAt: 1 }], matches: [], sessions: [], queue: [], active: [] };
  const sameButReordered = { ...base, players: [{ createdAt: 1, name: 'A', id: 'p1' }] };
  assert.deepEqual(diffState(base, sameButReordered), { sets: [], deletes: [] });
  const next = { ...base, players: [...base.players, { id: 'p2', name: 'B', createdAt: 2 }], queue: ['p1'] };
  const d = diffState(base, next);
  assert.deepEqual(d.sets.map((s) => s.path).sort(), ['live/current', 'players/p2']);
  assert.deepEqual(diffState(next, base).deletes, ['players/p2']);
  assert.equal(stable({ b: 1, a: [2, { d: 1, c: 2 }] }), stable({ a: [2, { c: 2, d: 1 }], b: 1 }));
});
