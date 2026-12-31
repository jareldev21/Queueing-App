# AthletiX

A queueing and ranking app for doubles badminton. Players register, join a queue, play 2v2 matches, and get ranked per session, per week, per month and all-time.

## Goal

To unify the queueing process for QMs without having to use different apps/tools.

## Features

- [x] Dashboard home page with live stats and links to every section (Queue, Rankings, Matches, Players); the address updates (#queue, #rankings...) so Back and shared links work
- [x] Register players (unique names)
- [x] Queueing sessions: start one for the night, end it when done
- [x] Doubles queue: first 4 waiting players are matched, with a "Change partners" option to rotate the pairings
- [x] Record who won and lost, with optional scores (the higher score wins; no ties)
- [x] Record matches played outside the queue, and delete mistakes
- [x] Rankings by session, this week (Mon–Sun), this month and all time
- [x] Backup and restore (JSON export/import)

## Ranking rules

- 3 points per win, 1 point per loss (showing up counts)
- Ties are broken by win rate, then point difference (needs scores), then name
- Players level on all three share a rank

Change the values in `POINTS` in `logic.js` to adjust.

## Run it

No build step. Modules need a web server, so don't open `index.html` directly:

```
python3 -m http.server 8000
# or: npx serve
```

Then open http://localhost:8000.

## Tests

```
node --test
```

## Files

- `index.html`, `style.css`: page shell and styles
- `main.js`: UI and state
- `store.js`, `firebase-config.js`, `firestore.rules`, `SETUP.md`: shared online version
- `logic.js`: ranking, period filters, validation, team pairing (pure functions)
- `logic.test.js`: unit tests

## Shared online version

By default data is saved per browser. To let players register from their own phones and see live queue and rankings, follow `SETUP.md` (free Firebase database, about 10 minutes). The organizer signs in to run the queue; everyone else can register and watch.

Extra files: `store.js` (local or Firebase storage), `firebase-config.js` (your keys), `firestore.rules` (security rules).
