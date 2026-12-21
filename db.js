'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const USE_FIRESTORE = process.env.FIRESTORE_ENABLED === 'true';

let firestoreDb = null;
let memoryCache = null;

function getFirestore() {
  if (!USE_FIRESTORE) return null;
  if (!firestoreDb) {
    const { Firestore } = require('@google-cloud/firestore');
    firestoreDb = new Firestore();
  }
  return firestoreDb;
}

function ensureLocalStore(defaultQuizzes) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const initial = { users: [], quizzes: defaultQuizzes, sessions: {} };
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
  }
}

async function initStore(defaultQuizzes) {
  if (USE_FIRESTORE) {
    const db = getFirestore();
    const col = db.collection('quizmaster');
    const [usersSnap, quizzesSnap, sessionsSnap] = await Promise.all([
      col.doc('users').get(),
      col.doc('quizzes').get(),
      col.doc('sessions').get()
    ]);

    const users = usersSnap.exists && Array.isArray(usersSnap.data().items)
      ? usersSnap.data().items
      : [];
    const quizzes = quizzesSnap.exists && Array.isArray(quizzesSnap.data().items) && quizzesSnap.data().items.length > 0
      ? quizzesSnap.data().items
      : defaultQuizzes;
    const sessions = sessionsSnap.exists && sessionsSnap.data().map && typeof sessionsSnap.data().map === 'object'
      ? sessionsSnap.data().map
      : {};

    memoryCache = { users, quizzes, sessions };

    if (!quizzesSnap.exists) {
      await col.doc('quizzes').set({ items: quizzes });
    }
    console.log(`[db] Firestore enabled: ${users.length} users, ${quizzes.length} quizzes, ${Object.keys(sessions).length} sessions`);
    return memoryCache;
  }

  ensureLocalStore(defaultQuizzes);
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    if (!parsed.sessions || typeof parsed.sessions !== 'object') parsed.sessions = {};
    memoryCache = parsed;
  } catch {
    memoryCache = { users: [], quizzes: defaultQuizzes, sessions: {} };
  }
  console.log(`[db] Using local JSON store: ${STORE_PATH}`);
  return memoryCache;
}

function getCachedStore(defaultQuizzes) {
  if (memoryCache) return memoryCache;
  ensureLocalStore(defaultQuizzes);
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    if (!parsed.sessions || typeof parsed.sessions !== 'object') parsed.sessions = {};
    memoryCache = parsed;
  } catch {
    memoryCache = { users: [], quizzes: defaultQuizzes, sessions: {} };
  }
  return memoryCache;
}

function persistStore(store) {
  memoryCache = store;

  if (USE_FIRESTORE) {
    const db = getFirestore();
    const col = db.collection('quizmaster');
    Promise.all([
      col.doc('users').set({ items: store.users || [] }),
      col.doc('quizzes').set({ items: store.quizzes || [] }),
      col.doc('sessions').set({ map: store.sessions || {} })
    ]).catch((err) => {
      console.error('[db] Firestore write failed:', err.message);
    });
    return;
  }

  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

module.exports = {
  USE_FIRESTORE,
  initStore,
  getCachedStore,
  persistStore
};
