import { diffState } from './logic.js';
import { firebaseConfig, FIREBASE_ENABLED } from './firebase-config.js';

export const EMPTY = { players: [], sessions: [], matches: [], queue: [], active: [] };
const KEY = 'badminton-queue-v1';
const FB = 'https://www.gstatic.com/firebasejs/10.12.2';

// ---- Local mode: everything lives in this browser ----
function localStore() {
  let listener = () => {};
  return {
    mode: 'local',
    subscribe(cb) {
      listener = cb;
      let s = structuredClone(EMPTY);
      try { s = { ...s, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* start empty */ }
      queueMicrotask(() => cb(s));
      return () => { listener = () => {}; };
    },
    async persist(_prev, next) {
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
    },
    auth: { isOrganizer: () => true, onChange() {}, signIn: async () => {}, signOut: async () => {} },
  };
}

// ---- Cloud mode: Firebase Firestore, shared live between everyone ----
async function cloudStore() {
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(`${FB}/firebase-app.js`),
    import(`${FB}/firebase-firestore.js`),
    import(`${FB}/firebase-auth.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const db = fs.getFirestore(app);
  const auth = au.getAuth(app);
  const parts = { players: [], matches: [], sessions: [], live: {} };
  let authCb = () => {};
  au.onAuthStateChanged(auth, () => authCb());

  return {
    mode: 'cloud',
    subscribe(cb, onError = () => {}) {
      const emit = () => cb({
        players: parts.players, matches: parts.matches, sessions: parts.sessions,
        queue: parts.live.queue ?? [], active: parts.live.active ?? [],
      });
      const stops = ['players', 'matches', 'sessions'].map((name) =>
        fs.onSnapshot(fs.collection(db, name), (snap) => {
          parts[name] = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          emit();
        }, onError));
      stops.push(fs.onSnapshot(fs.doc(db, 'live', 'current'), (snap) => {
        parts.live = snap.exists() ? snap.data() : {};
        emit();
      }, onError));
      return () => stops.forEach((s) => s());
    },
    async persist(prev, next) {
      const { sets, deletes } = diffState(prev, next);
      if (!sets.length && !deletes.length) return;
      const batch = fs.writeBatch(db);
      for (const { path, data } of sets) batch.set(fs.doc(db, path), data);
      for (const path of deletes) batch.delete(fs.doc(db, path));
      await batch.commit();
    },
    auth: {
      // Rules (firestore.rules) are what actually restrict writes; this only decides which buttons to show.
      isOrganizer: () => !!auth.currentUser?.email,
      onChange: (cb) => { authCb = cb; },
      signIn: (email, password) => au.signInWithEmailAndPassword(auth, email, password),
      signOut: () => au.signOut(auth),
    },
  };
}

export async function createStore() {
  if (!FIREBASE_ENABLED) return localStore();
  try {
    return await cloudStore();
  } catch (e) {
    console.error('Cloud store failed to start', e);
    const s = localStore();
    s.startupError = 'Could not reach the shared database, so changes are only saved on this device.';
    return s;
  }
}
