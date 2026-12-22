'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { initStore, getCachedStore, persistStore } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const ADJECTIVES = [
  'EPIC', 'MIGHTY', 'SAVAGE', 'COSMIC', 'TURBO', 'NEON',
  'HYPER', 'BRAVE', 'LUCKY', 'SWIFT', 'PIXEL', 'MEGA',
  'CYBER', 'ROYAL', 'SONIC', 'WILD'
];

const NOUNS = [
  'WOLF', 'BEAR', 'HERO', 'NINJA', 'TIGER', 'HAWK',
  'DRAGON', 'COMET', 'KNIGHT', 'FOX', 'PANDA', 'WIZARD',
  'PHOENIX', 'SHARK', 'LYNX', 'ROBOT'
];

const AVATARS = ['🦸', '🦹', '🧙', '🥷', '🦊', '🐼', '🐯', '🦁', '🚀', '⚡', '🎮', '👾'];

const DEFAULT_QUIZZES = [
  {
    id: 'general-knowledge',
    title: 'Classic General Knowledge',
    description: 'A fast 5-question trivia warm-up covering capitals, science, math, art, and geography.',
    difficulty: 'MEDIUM',
    timePerQuestion: 30,
    owner: 'system',
    isGlobal: true,
    isFavorite: true,
    isDraft: false,
    attemptCount: 4,
    questions: [
      {
        text: 'What is the capital of France?',
        options: ['London', 'Paris', 'Berlin', 'Madrid'],
        correctIndex: 1
      },
      {
        text: 'Which planet is known as the Red Planet?',
        options: ['Venus', 'Mars', 'Jupiter', 'Saturn'],
        correctIndex: 1
      },
      {
        text: 'What is 2 + 2?',
        options: ['3', '4', '5', '6'],
        correctIndex: 1
      },
      {
        text: 'Who painted the Mona Lisa?',
        options: ['Van Gogh', 'Picasso', 'Leonardo da Vinci', 'Michelangelo'],
        correctIndex: 2
      },
      {
        text: 'What is the largest ocean on Earth?',
        options: ['Atlantic', 'Indian', 'Arctic', 'Pacific'],
        correctIndex: 3
      }
    ]
  },
  {
    id: 'web-dev-sprint',
    title: 'Web Dev Sprint',
    description: 'Core HTTP, HTML accessibility, CSS box model, and JavaScript JSON fundamentals.',
    difficulty: 'EASY',
    timePerQuestion: 20,
    owner: 'system',
    isGlobal: true,
    isFavorite: false,
    isDraft: false,
    attemptCount: 2,
    questions: [
      {
        text: 'Which HTTP status code indicates a resource was not found?',
        options: ['200', '301', '404', '500'],
        correctIndex: 2
      },
      {
        text: 'Which HTML attribute links a <label> directly to an <input>?',
        options: ['name', 'for', 'target', 'aria-live'],
        correctIndex: 1
      },
      {
        text: 'Which CSS property creates space inside an element border?',
        options: ['margin', 'padding', 'gap', 'outline'],
        correctIndex: 1
      },
      {
        text: 'Which JavaScript method converts a JSON string into an object?',
        options: ['JSON.parse()', 'JSON.stringify()', 'Object.keys()', 'Array.from()'],
        correctIndex: 0
      }
    ]
  }
];

function ensureStore() {
  return getCachedStore(DEFAULT_QUIZZES);
}

function readStore() {
  return getCachedStore(DEFAULT_QUIZZES);
}

function writeStore(store) {
  persistStore(store);
}

function sanitizeQuizForPlayer(quiz) {
  return {
    id: quiz.id,
    title: quiz.title,
    description: quiz.description || '',
    difficulty: quiz.difficulty || 'MEDIUM',
    timePerQuestion: quiz.timePerQuestion || 30,
    owner: quiz.owner || 'system',
    questions: quiz.questions.map((q) => ({
      text: q.text,
      code: q.code || '',
      options: q.options
    }))
  };
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, expectedHex] = String(stored || '').split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

// Persisted sessions + in-memory live lobby state
const sessions = new Map(); // token -> { userId, username, email, createdAt }
const players = new Map();  // playerId -> { id, name, avatar, score, joinedAt }
const sseClients = new Set(); // res objects
const activeGame = {
  isActive: false,
  quizId: 'general-knowledge',
  // Enabled by default:
  showCorrectAnswers: true,
  hostControlled: true,
  autoAdvance: true,
  allowCustomName: true,
  // Disabled by default:
  allowLateJoin: false,
  allowSelfStart: false,
  showOptionText: false,
  showQuestionText: false,
  showScoreToPlayers: false,
  allowReplay: false,
  joinPin: '',
  leaderboardMode: 'after_quiz', // 'after_quiz' | 'after_each' | 'off'
  showingLeaderboard: false,
  startedAt: null,
  currentQuestionIndex: 0,
  answeredPlayerIds: new Set(),
  gradedAnswers: new Set() // `${playerId}:${quizId}:${qIndex}` — prevents double-scoring while allowing multi-question scoring
};

function loadSessionsFromStore() {
  const store = readStore();
  sessions.clear();
  for (const [token, sess] of Object.entries(store.sessions || {})) {
    if (sess && sess.userId) sessions.set(token, sess);
  }
}

function saveSession(token, sessionObj) {
  sessions.set(token, sessionObj);
  const store = readStore();
  store.sessions = store.sessions || {};
  store.sessions[token] = sessionObj;
  writeStore(store);
}

function deleteSession(token) {
  if (!token) return;
  sessions.delete(token);
  const store = readStore();
  if (store.sessions && store.sessions[token]) {
    delete store.sessions[token];
    writeStore(store);
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const result = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

function getSession(req) {
  const cookies = parseCookies(req);
  const token = cookies.qm_session;
  if (!token) return null;
  return sessions.get(token) || null;
}

function setSessionCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `qm_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`
  );
}

function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    'qm_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'
  );
}

function getLobbyState() {
  const store = readStore();
  const quiz = store.quizzes.find((q) => q.id === activeGame.quizId) || store.quizzes[0];
  const playerList = Array.from(players.values()).sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  const totalPlayers = playerList.length;
  const answeredCount = Array.from(activeGame.answeredPlayerIds).filter((id) => players.has(id)).length;
  return {
    isActive: activeGame.isActive,
    allowLateJoin: activeGame.allowLateJoin,
    showCorrectAnswers: activeGame.showCorrectAnswers,
    allowSelfStart: activeGame.allowSelfStart,
    showOptionText: activeGame.showOptionText,
    showQuestionText: activeGame.showQuestionText,
    showScoreToPlayers: activeGame.showScoreToPlayers,
    hostControlled: activeGame.hostControlled,
    allowCustomName: activeGame.allowCustomName,
    requirePin: Boolean(activeGame.joinPin),
    leaderboardMode: activeGame.leaderboardMode,
    autoAdvance: activeGame.autoAdvance,
    allowReplay: activeGame.allowReplay,
    showingLeaderboard: activeGame.showingLeaderboard,
    quizId: quiz ? quiz.id : null,
    quizTitle: quiz ? quiz.title : 'Quiz',
    totalQuestions: quiz ? quiz.questions.length : 0,
    currentQuestionIndex: activeGame.currentQuestionIndex,
    answeredCount,
    totalPlayers,
    allAnswered: totalPlayers > 0 && answeredCount >= totalPlayers,
    players: playerList.map((p) => ({
      ...p,
      answeredCurrent: activeGame.answeredPlayerIds.has(p.id)
    }))
  };
}

function broadcastLobby() {
  const payload = `event: lobby\ndata: ${JSON.stringify(getLobbyState())}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const contentType = req.headers['content-type'] || '';
      if (contentType.includes('application/json')) {
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch {
          reject(new Error('Invalid JSON'));
        }
      } else if (contentType.includes('application/x-www-form-urlencoded')) {
        resolve(Object.fromEntries(new URLSearchParams(raw)));
      } else {
        resolve({ raw });
      }
    });
    req.on('error', reject);
  });
}

function serveFile(res, filename, contentType) {
  const filePath = path.join(PUBLIC_DIR, filename);
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const content = fs.readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': contentType });
  res.end(content);
}

function generateName() {
  const adj = ADJECTIVES[crypto.randomInt(ADJECTIVES.length)];
  const noun = NOUNS[crypto.randomInt(NOUNS.length)];
  const num = String(crypto.randomInt(1, 100)).padStart(2, '0');
  const avatar = AVATARS[crypto.randomInt(AVATARS.length)];
  return { name: `${adj} ${noun} ${num}`, avatar };
}

function safeId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {
    // --- Static Assets ---
    if (method === 'GET' && pathname === '/styles.css') {
      return serveFile(res, 'styles.css', 'text/css; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/theme.js') {
      return serveFile(res, 'theme.js', 'application/javascript; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/excel-import.js') {
      return serveFile(res, 'excel-import.js', 'application/javascript; charset=utf-8');
    }
    if (method === 'GET' && (pathname === '/favicon.svg' || pathname === '/favicon.ico')) {
      return serveFile(res, 'favicon.svg', 'image/svg+xml; charset=utf-8');
    }

    // --- HTML Page Routes ---
    if (method === 'GET' && (pathname === '/' || pathname === '/join')) {
      return serveFile(res, 'index.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/waiting') {
      return serveFile(res, 'waiting.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/quiz') {
      return serveFile(res, 'quiz.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/login') {
      return serveFile(res, 'login.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/register') {
      return serveFile(res, 'register.html', 'text/html; charset=utf-8');
    }
    if (
      method === 'GET' &&
      (pathname === '/dashboard' || pathname === '/host' || pathname === '/quizzes')
    ) {
      if (!getSession(req)) {
        return redirect(res, '/login');
      }
      return serveFile(res, 'dashboard.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/library') {
      if (!getSession(req)) return redirect(res, '/login');
      return serveFile(res, 'library.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/global') {
      return serveFile(res, 'global.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/leaderboard') {
      return serveFile(res, 'leaderboard.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/profile') {
      if (!getSession(req)) return redirect(res, '/login');
      return serveFile(res, 'profile.html', 'text/html; charset=utf-8');
    }
    if (method === 'GET' && pathname === '/quiz_presenter') {
      if (!getSession(req)) {
        return redirect(res, '/login');
      }
      return serveFile(res, 'quiz_presenter.html', 'text/html; charset=utf-8');
    }

    // --- Real-time SSE Stream ---
    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
      res.write(`event: lobby\ndata: ${JSON.stringify(getLobbyState())}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // --- Player & Lobby API ---
    if (method === 'GET' && pathname === '/api/generate-name') {
      return sendJson(res, 200, generateName());
    }

    if (method === 'GET' && pathname === '/api/lobby') {
      return sendJson(res, 200, getLobbyState());
    }

    if (method === 'POST' && pathname === '/api/players/join') {
      const body = await readBody(req);
      const name = String(body.name || '').trim().toUpperCase().slice(0, 32);
      const avatar = String(body.avatar || '🎮').slice(0, 4);
      if (!name) {
        return sendJson(res, 400, { error: 'Player name is required.' });
      }
      const cleanId = typeof body.id === 'string' && /^[a-zA-Z0-9_-]{3,40}$/.test(body.id.trim())
        ? body.id.trim()
        : '';
      const existingId = cleanId || safeId('p');
      if (activeGame.isActive && !activeGame.allowLateJoin && !players.has(existingId)) {
        return sendJson(res, 403, { error: 'Mid-game joins are currently disabled by the host.' });
      }
      if (activeGame.joinPin && !players.has(existingId)) {
        const providedPin = String(body.pin || '').trim().toUpperCase();
        if (providedPin !== activeGame.joinPin) {
          return sendJson(res, 403, { error: 'Incorrect or missing quiz PIN.' });
        }
      }
      const player = {
        id: existingId,
        name,
        avatar,
        score: players.get(existingId)?.score || 0,
        joinedAt: players.get(existingId)?.joinedAt || Date.now()
      };
      players.set(existingId, player);
      broadcastLobby();
      return sendJson(res, 200, { player, lobby: getLobbyState() });
    }

    if (method === 'POST' && pathname === '/api/players/leave') {
      const body = await readBody(req);
      if (body.id && players.has(body.id)) {
        players.delete(body.id);
        broadcastLobby();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/players/score') {
      const body = await readBody(req);
      const player = body.id ? players.get(body.id) : null;
      if (player) {
        player.score = Math.max(0, Number(body.score) || 0);
        if (body.answered === true) {
          activeGame.answeredPlayerIds.add(player.id);
        }
        broadcastLobby();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/players/answer') {
      const body = await readBody(req);
      const store = readStore();
      const quizId = body.quizId || activeGame.quizId;
      const quiz = store.quizzes.find((q) => q.id === quizId) || store.quizzes[0];
      const qIndex = Number(body.questionIndex);
      const selectedIndex = Number(body.selectedIndex);
      const question = quiz && Number.isInteger(qIndex) ? quiz.questions[qIndex] : null;
      if (!question) {
        return sendJson(res, 400, { error: 'Invalid question index.' });
      }
      const correct = Number.isInteger(selectedIndex) && selectedIndex === question.correctIndex;
      const player = body.id ? players.get(body.id) : null;
      if (player) {
        const answerKey = `${player.id}:${quiz.id}:${qIndex}`;
        if (!activeGame.gradedAnswers.has(answerKey)) {
          activeGame.gradedAnswers.add(answerKey);
          if (correct) {
            player.score = (player.score || 0) + 10;
          }
        }
        activeGame.answeredPlayerIds.add(player.id);
        broadcastLobby();
      }
      const isLive = Boolean(body.isLive);
      const revealToPlayer = isLive ? activeGame.showCorrectAnswers : activeGame.showCorrectAnswers;
      return sendJson(res, 200, {
        ok: true,
        showCorrectAnswers: revealToPlayer,
        showScoreToPlayers: activeGame.showScoreToPlayers,
        correct: revealToPlayer ? correct : null,
        correctIndex: revealToPlayer ? question.correctIndex : null,
        score: activeGame.showScoreToPlayers && player ? player.score : null,
        lobby: getLobbyState()
      });
    }

    if (method === 'POST' && pathname === '/api/host/reveal') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req);
      const store = readStore();
      const quiz = store.quizzes.find((q) => q.id === activeGame.quizId) || store.quizzes[0];
      const qIndex = Number(body.questionIndex);
      const question = quiz && Number.isInteger(qIndex) ? quiz.questions[qIndex] : null;
      if (!question) return sendJson(res, 404, { error: 'Question not found.' });
      return sendJson(res, 200, { correctIndex: question.correctIndex });
    }

    if (method === 'POST' && pathname === '/api/host/reset') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req);
      activeGame.isActive = false;
      activeGame.startedAt = null;
      activeGame.currentQuestionIndex = 0;
      activeGame.showingLeaderboard = false;
      activeGame.answeredPlayerIds.clear();
      activeGame.gradedAnswers.clear();
      if (body.clearPlayers === true) {
        players.clear();
      } else {
        for (const p of players.values()) p.score = 0;
      }
      broadcastLobby();
      return sendJson(res, 200, { ok: true, lobby: getLobbyState() });
    }

    if (method === 'POST' && pathname === '/api/host/question') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req);
      activeGame.currentQuestionIndex = Math.max(0, Number(body.index) || 0);
      if (typeof body.showingLeaderboard === 'boolean') {
        activeGame.showingLeaderboard = body.showingLeaderboard;
      } else {
        activeGame.showingLeaderboard = false;
      }
      activeGame.answeredPlayerIds.clear();
      broadcastLobby();
      return sendJson(res, 200, getLobbyState());
    }

    // --- Quiz API ---
    if (method === 'GET' && pathname === '/api/global-quizzes') {
      const store = readStore();
      const globalQuizzes = store.quizzes
        .filter((q) => q.isGlobal !== false && !q.isDraft)
        .map((q) => ({
          id: q.id,
          title: q.title,
          description: q.description || '',
          difficulty: q.difficulty || 'MEDIUM',
          timePerQuestion: q.timePerQuestion || 30,
          owner: q.owner || 'system',
          totalQuestions: q.questions.length,
          attemptCount: Number(q.attemptCount) || 0
        }));
      const totalAttempts = globalQuizzes.reduce((sum, q) => sum + q.attemptCount, 0);
      return sendJson(res, 200, { quizzes: globalQuizzes, totalAttempts });
    }

    if (method === 'GET' && pathname === '/api/quiz/active') {
      const store = readStore();
      const quizId = url.searchParams.get('id') || activeGame.quizId;
      const quiz = store.quizzes.find((q) => q.id === quizId) || store.quizzes[0];
      if (!quiz) {
        return sendJson(res, 404, { error: 'No quizzes available.' });
      }
      return sendJson(res, 200, { quiz: sanitizeQuizForPlayer(quiz) });
    }

    if (method === 'POST' && pathname.startsWith('/api/quizzes/') && pathname.endsWith('/attempt')) {
      const id = pathname.slice('/api/quizzes/'.length, -'/attempt'.length);
      const store = readStore();
      const quiz = store.quizzes.find((q) => q.id === id);
      if (quiz) {
        quiz.attemptCount = (Number(quiz.attemptCount) || 0) + 1;
        writeStore(store);
      }
      return sendJson(res, 200, { ok: true, attemptCount: quiz ? quiz.attemptCount : 0 });
    }

    if (method === 'POST' && pathname.startsWith('/api/quizzes/') && pathname.endsWith('/toggle')) {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const id = pathname.slice('/api/quizzes/'.length, -'/toggle'.length);
      const body = await readBody(req);
      const store = readStore();
      const quiz = store.quizzes.find((q) => q.id === id);
      if (!quiz) return sendJson(res, 404, { error: 'Quiz not found.' });
      if (quiz.owner !== session.username) {
        return sendJson(res, 403, { error: 'You can only modify quizzes you own.' });
      }
      if (typeof body.isGlobal === 'boolean') quiz.isGlobal = body.isGlobal;
      if (typeof body.isFavorite === 'boolean') quiz.isFavorite = body.isFavorite;
      if (typeof body.isDraft === 'boolean') quiz.isDraft = body.isDraft;
      writeStore(store);
      return sendJson(res, 200, { quiz });
    }

    if (method === 'POST' && pathname === '/api/quizzes/bulk-delete') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req);
      const ids = new Set(Array.isArray(body.ids) ? body.ids : []);
      const store = readStore();
      const unauthorized = store.quizzes.some((q) => ids.has(q.id) && q.owner !== session.username);
      if (unauthorized) {
        return sendJson(res, 403, { error: 'You can only delete quizzes you own.' });
      }
      const remaining = store.quizzes.filter((q) => !ids.has(q.id));
      if (remaining.length === 0) {
        return sendJson(res, 400, { error: 'At least one quiz must remain.' });
      }
      store.quizzes = remaining;
      writeStore(store);
      if (!store.quizzes.some((q) => q.id === activeGame.quizId)) {
        activeGame.quizId = store.quizzes[0].id;
        activeGame.isActive = false;
        broadcastLobby();
      }
      return sendJson(res, 200, { ok: true, deleted: ids.size });
    }

    if (method === 'GET' && pathname === '/api/quizzes') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const store = readStore();
      return sendJson(res, 200, {
        user: { username: session.username, email: session.email },
        activeQuizId: activeGame.quizId,
        isActive: activeGame.isActive,
        quizzes: store.quizzes
      });
    }

    if (method === 'POST' && pathname === '/api/quizzes') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req);
      const title = String(body.title || '').trim();
      const difficulty = ['EASY', 'MEDIUM', 'HARD'].includes(String(body.difficulty).toUpperCase())
        ? String(body.difficulty).toUpperCase()
        : 'MEDIUM';
      const timePerQuestion = Math.min(120, Math.max(5, Number(body.timePerQuestion) || 30));
      const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
      const questions = rawQuestions
        .map((q) => ({
          text: String(q.text || '').trim(),
          code: String(q.code || '').replace(/\r\n/g, '\n').trimEnd().slice(0, 4000),
          options: Array.isArray(q.options) ? q.options.map((o) => String(o || '').trim()).slice(0, 4) : [],
          correctIndex: Math.min(3, Math.max(0, Number(q.correctIndex) || 0))
        }))
        .filter((q) => q.text && q.options.length === 4 && q.options.every(Boolean));

      if (!title || questions.length === 0) {
        return sendJson(res, 400, { error: 'Please provide a quiz title and at least one complete question (4 options).' });
      }
      const store = readStore();
      const quiz = {
        id: safeId('quiz'),
        title,
        description: String(body.description || '').trim(),
        difficulty,
        timePerQuestion,
        owner: session.username,
        isGlobal: Boolean(body.isGlobal),
        isFavorite: false,
        isDraft: Boolean(body.isDraft),
        attemptCount: 0,
        questions
      };
      store.quizzes.push(quiz);
      writeStore(store);
      return sendJson(res, 201, { quiz });
    }

    if (method === 'PUT' && pathname.startsWith('/api/quizzes/')) {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const id = pathname.slice('/api/quizzes/'.length);
      const body = await readBody(req);
      const store = readStore();
      const quiz = store.quizzes.find((q) => q.id === id);
      if (!quiz) return sendJson(res, 404, { error: 'Quiz not found.' });
      if (quiz.owner !== session.username) {
        return sendJson(res, 403, { error: 'You can only edit quizzes you own.' });
      }
      const title = String(body.title || '').trim();
      const difficulty = ['EASY', 'MEDIUM', 'HARD'].includes(String(body.difficulty).toUpperCase())
        ? String(body.difficulty).toUpperCase()
        : quiz.difficulty;
      const timePerQuestion = Math.min(120, Math.max(5, Number(body.timePerQuestion) || quiz.timePerQuestion || 30));
      const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
      const questions = rawQuestions
        .map((q) => ({
          text: String(q.text || '').trim(),
          code: String(q.code || '').replace(/\r\n/g, '\n').trimEnd().slice(0, 4000),
          options: Array.isArray(q.options) ? q.options.map((o) => String(o || '').trim()).slice(0, 4) : [],
          correctIndex: Math.min(3, Math.max(0, Number(q.correctIndex) || 0))
        }))
        .filter((q) => q.text && q.options.length === 4 && q.options.every(Boolean));
      if (!title || questions.length === 0) {
        return sendJson(res, 400, { error: 'Provide a title and at least one complete question (4 options).' });
      }
      quiz.title = title;
      quiz.description = String(body.description || '').trim();
      quiz.difficulty = difficulty;
      quiz.timePerQuestion = timePerQuestion;
      if (typeof body.isGlobal === 'boolean') quiz.isGlobal = body.isGlobal;
      if (typeof body.isDraft === 'boolean') quiz.isDraft = body.isDraft;
      quiz.questions = questions;
      writeStore(store);
      return sendJson(res, 200, { quiz });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/quizzes/')) {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const id = pathname.slice('/api/quizzes/'.length);
      const store = readStore();
      const idx = store.quizzes.findIndex((q) => q.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Quiz not found.' });
      if (store.quizzes[idx].owner !== session.username) {
        return sendJson(res, 403, { error: 'You can only delete quizzes you own.' });
      }
      if (store.quizzes.length <= 1) {
        return sendJson(res, 400, { error: 'At least one quiz must remain.' });
      }
      store.quizzes.splice(idx, 1);
      writeStore(store);
      if (activeGame.quizId === id) {
        activeGame.quizId = store.quizzes[0].id;
        activeGame.isActive = false;
        broadcastLobby();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/host/settings') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      return sendJson(res, 200, {
        joinPin: activeGame.joinPin,
        allowCustomName: activeGame.allowCustomName,
        requirePin: Boolean(activeGame.joinPin)
      });
    }

    if (method === 'POST' && pathname === '/api/host/status') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req);
      const store = readStore();
      if (body.quizId) {
        const exists = store.quizzes.some((q) => q.id === body.quizId);
        if (!exists) return sendJson(res, 404, { error: 'Quiz not found.' });
        activeGame.quizId = body.quizId;
      }
      if (typeof body.allowLateJoin === 'boolean') {
        activeGame.allowLateJoin = body.allowLateJoin;
      }
      if (typeof body.showCorrectAnswers === 'boolean') {
        activeGame.showCorrectAnswers = body.showCorrectAnswers;
      }
      if (typeof body.allowSelfStart === 'boolean') {
        activeGame.allowSelfStart = body.allowSelfStart;
      }
      if (typeof body.showOptionText === 'boolean') {
        activeGame.showOptionText = body.showOptionText;
      }
      if (typeof body.showQuestionText === 'boolean') {
        activeGame.showQuestionText = body.showQuestionText;
      }
      if (typeof body.showScoreToPlayers === 'boolean') {
        activeGame.showScoreToPlayers = body.showScoreToPlayers;
      }
      if (typeof body.hostControlled === 'boolean') {
        activeGame.hostControlled = body.hostControlled;
      }
      if (typeof body.allowCustomName === 'boolean') {
        activeGame.allowCustomName = body.allowCustomName;
      }
      if (typeof body.joinPin === 'string') {
        activeGame.joinPin = body.joinPin.trim().toUpperCase().slice(0, 12);
      }
      if (['after_quiz', 'after_each', 'off'].includes(body.leaderboardMode)) {
        activeGame.leaderboardMode = body.leaderboardMode;
      }
      if (typeof body.autoAdvance === 'boolean') {
        activeGame.autoAdvance = body.autoAdvance;
      }
      if (typeof body.allowReplay === 'boolean') {
        activeGame.allowReplay = body.allowReplay;
      }
      if (typeof body.showingLeaderboard === 'boolean') {
        activeGame.showingLeaderboard = body.showingLeaderboard;
      }
      if (typeof body.isActive === 'boolean') {
        activeGame.isActive = body.isActive;
        activeGame.startedAt = body.isActive ? Date.now() : null;
        activeGame.currentQuestionIndex = 0;
        activeGame.showingLeaderboard = false;
        activeGame.answeredPlayerIds.clear();
        activeGame.gradedAnswers.clear();
        if (body.isActive) {
          for (const p of players.values()) p.score = 0;
        }
      }
      broadcastLobby();
      return sendJson(res, 200, getLobbyState());
    }

    // --- Profile API (Fixes the 404 found on live /profile) ---
    if (method === 'GET' && pathname === '/api/profile') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const store = readStore();
      const user = store.users.find((u) => u.id === session.userId);
      if (!user) return sendJson(res, 404, { error: 'User not found.' });
      const userQuizzes = store.quizzes.filter((q) => q.owner === user.username);
      const totalQuestions = userQuizzes.reduce((sum, q) => sum + q.questions.length, 0);
      return sendJson(res, 200, {
        username: user.username,
        email: user.email,
        role: 'Host',
        memberSince: user.createdAt,
        stats: { quizzes: userQuizzes.length, questions: totalQuestions }
      });
    }

    if (method === 'POST' && pathname === '/api/profile') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      if (username.length < 3) return sendJson(res, 400, { error: 'Username must be at least 3 characters.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });
      const store = readStore();
      const user = store.users.find((u) => u.id === session.userId);
      if (!user) return sendJson(res, 404, { error: 'User not found.' });
      const conflict = store.users.some(
        (u) => u.id !== user.id && (u.username.toLowerCase() === username.toLowerCase() || u.email === email)
      );
      if (conflict) return sendJson(res, 409, { error: 'Username or email already in use.' });
      const oldUsername = user.username;
      user.username = username;
      user.email = email;
      for (const q of store.quizzes) {
        if (q.owner === oldUsername) q.owner = username;
      }
      writeStore(store);
      session.username = username;
      session.email = email;
      return sendJson(res, 200, { ok: true, username, email });
    }

    if (method === 'POST' && pathname === '/api/profile/password') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const body = await readBody(req);
      const current = String(body.currentPassword || '');
      const next = String(body.newPassword || '');
      const confirm = String(body.confirmPassword || '');
      if (next.length < 6) return sendJson(res, 400, { error: 'New password must be at least 6 characters.' });
      if (next !== confirm) return sendJson(res, 400, { error: 'New passwords do not match.' });
      const store = readStore();
      const user = store.users.find((u) => u.id === session.userId);
      if (!user || !verifyPassword(current, user.passwordHash)) {
        return sendJson(res, 401, { error: 'Current password is incorrect.' });
      }
      user.passwordHash = hashPassword(next);
      writeStore(store);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'DELETE' && pathname === '/api/profile') {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'Unauthorized' });
      const store = readStore();
      store.users = store.users.filter((u) => u.id !== session.userId);
      writeStore(store);
      const cookies = parseCookies(req);
      if (cookies.qm_session) deleteSession(cookies.qm_session);
      clearSessionCookie(res);
      return sendJson(res, 200, { ok: true, redirect: '/' });
    }

    // --- Auth API ---
    if (method === 'POST' && pathname === '/api/register') {
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const password2 = String(body.password2 || '');

      if (username.length < 3) return sendJson(res, 400, { error: 'Username must be at least 3 characters.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });
      if (password.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
      if (password !== password2) return sendJson(res, 400, { error: 'Passwords do not match.' });

      const store = readStore();
      const exists = store.users.some(
        (u) => u.username.toLowerCase() === username.toLowerCase() || u.email === email
      );
      if (exists) {
        return sendJson(res, 409, { error: 'Username or email is already registered.' });
      }
      const user = {
        id: safeId('usr'),
        username,
        email,
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString()
      };
      store.users.push(user);
      writeStore(store);

      const token = crypto.randomBytes(24).toString('hex');
      saveSession(token, { userId: user.id, username: user.username, email: user.email, createdAt: Date.now() });
      setSessionCookie(res, token);
      return sendJson(res, 201, { user: { username: user.username, email: user.email }, redirect: '/library' });
    }

    if (method === 'POST' && pathname === '/api/login') {
      const body = await readBody(req);
      const identifier = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');
      const store = readStore();
      const user = store.users.find(
        (u) => u.username.toLowerCase() === identifier || u.email === identifier
      );
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return sendJson(res, 401, { error: 'Invalid username/email or password.' });
      }
      const token = crypto.randomBytes(24).toString('hex');
      saveSession(token, { userId: user.id, username: user.username, email: user.email, createdAt: Date.now() });
      setSessionCookie(res, token);
      return sendJson(res, 200, { user: { username: user.username, email: user.email }, redirect: '/library' });
    }

    if (method === 'POST' && pathname === '/api/logout') {
      const cookies = parseCookies(req);
      if (cookies.qm_session) deleteSession(cookies.qm_session);
      clearSessionCookie(res);
      return sendJson(res, 200, { ok: true, redirect: '/' });
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Cannot ${method} ${pathname}`);
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

(async () => {
  await initStore(DEFAULT_QUIZZES);
  loadSessionsFromStore();
  server.listen(PORT, () => {
    console.log(`Quiz Master Clone running at http://localhost:${PORT}`);
  });
})();
