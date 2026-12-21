# QuizMaster.

A fast, real-time multiplayer quiz platform with **Server-Sent Events (SSE)**, **Firestore persistence** (with automatic local JSON fallback), **server-side answer grading**, an **animated podium leaderboard**, and a **projector-ready presenter mode**.

**Live App:** https://quiz-master-352602274756.asia-south1.run.app  
**Repository:** https://github.com/VenkateshW22/vk-quiz-master

---

## Features

### For Players & Participants
- **QR Code Join-Only Mode (`/join`)**: Clean distraction-free entry showing only name generation (and optional custom name / Join PIN) and joining the lobby — no extra navigation clutter.
- **3-Try Random Name Generator (`/` & `/join`)**: Generates uppercase player handles with emoji avatars (or custom names when enabled by the host).
- **Locked Participant Views (`/waiting` & `/quiz?mode=live`)**: Once joined, participants don't see exit/leave/host links — just the live timer, progress, question (if enabled), and the **4 color-coded options**:
  - `▲` Crimson Red (`#e11d48`)
  - `◆` Royal Blue (`#2563eb`)
  - `●` Amber Gold (`#d97706`)
  - `■` Emerald Green (`#059669`)
- **Global Arena (`/global`)**: Public quiz directory with search, live attempt counts, pagination, and instant self-paced solo play.
- **Server-Side Grading**: Answer keys (`correctIndex`) are never sent to player browsers. Double-scoring on the same question is prevented via per-question server deduplication (`${playerId}:${quizId}:${qIndex}`).

### For Hosts & Classrooms
- **Clean Presenter Mode (`/quiz_presenter`)**:
  - Pre-start lobby screen with live participant count, **`▶️ START QUIZ`** (auto-enters fullscreen), and **`📱 SHOW QR CODE`**.
  - Minimal projected top bar: timer, `👥 participants`, `✓ answered/total`, **`⚙️ Controls`** modal, **`⛶ Full`** fullscreen toggle, **`📱 QR`**, and **`Leaderboard`**.
  - **`✅ All participants have answered!`** live banner.
  - All host settings tucked cleanly inside **`⚙️ Controls`** (never cluttering the projector).
- **Live Host Controls (synced between `/dashboard` and `/quiz_presenter`)**:
  - **Join PIN** (`joinPin`): Optional PIN required to join; shown prominently inside the QR modal and never leaked in public `/api/lobby` responses.
  - **Allow Custom Names** (`allowCustomName`): Toggle between random-only handles and custom typed names.
  - **Allow Mid-Game Joins** (`allowLateJoin`): Lock out new players after the quiz starts.
  - **Allow Players to Start on Their Own** (`allowSelfStart`): Let waiting players launch self-paced play or wait strictly for the host.
  - **Show Correct Answers** (`showCorrectAnswers`): Reveal right/wrong feedback to players or record answers neutrally.
  - **Show Question on Player Screens** (`showQuestionText`): Display questions on phones or project them only on the host screen.
  - **Show Option Text / Symbols Only** (`showOptionText`): Show full option text or large `▲ ◆ ● ■` symbols only (Kahoot style).
  - **Host-Controlled Flow** (`hostControlled`): Advance every connected phone together via the host, or let players self-pace.
  - **Auto-Advance** (`autoAdvance`): Automatically reveal and advance when the timer hits `0s` or all participants have answered.
  - **Leaderboard Mode** (`leaderboardMode`): `after_quiz`, `after_each`, or `off`.
  - **Allow Play Again** (`allowReplay`): Enable or disable quiz retakes.
  - **Reset Quiz State** (`POST /api/host/reset`): Reset scores/progress/answers while optionally keeping connected players in the lobby.
- **Animated Podium Leaderboard (`/leaderboard` & inline in Presenter)**: Staggered Top-3 podium rise animation, sliding rank rows with animated score bars, live participant count badge, and confetti burst on final results.
- **Library (`/library`) & Profile (`/profile`)**:
  - Working search, filter tabs (`ALL`, `FAVORITES`, `DRAFTS`, `GLOBAL`), in-page **Create / Edit Quiz modal**, bulk delete (owner-checked), favorite toggle, and global sharing toggle.
  - Full account profile with quiz/question stats, edit profile, change password, and delete account.
- **Dark / Light Hairline Grid Theme**: Persisted in `localStorage` across every page (`☾` / `☀`).

---

## Project Structure

```text
.
├── server.js                    # HTTP router, SSE stream, auth, lobby, grading & REST APIs
├── db.js                        # Firestore persistence with automatic local JSON fallback
├── Dockerfile                   # Node 22 Alpine container for Google Cloud Run
├── render.yaml                  # Optional Render Web Service blueprint
├── package.json                 # Dependencies (@google-cloud/firestore)
├── .github/workflows/deploy.yml # Auto-deploy to Google Cloud Run on push to main
└── public/
    ├── styles.css               # Unified hairline-grid dark/light design system & animations
    ├── theme.js                 # Shared theme toggle & brand monogram injector
    ├── favicon.svg              # Vector Q monogram icon
    ├── index.html               # / and /join (QR join-only mode)
    ├── waiting.html             # /waiting (locked SSE lobby)
    ├── quiz.html                # /quiz (live host-synced & solo play)
    ├── quiz_presenter.html      # /quiz_presenter (clean projector mode + Controls modal)
    ├── leaderboard.html         # /leaderboard (animated live rankings & podium)
    ├── dashboard.html           # /dashboard & /host (lobby, builder, QR modal, controls)
    ├── library.html             # /library (search, filters, create/edit modal, bulk delete)
    ├── global.html              # /global (public Global Arena directory)
    ├── profile.html             # /profile (stats, edit info, password, delete account)
    ├── login.html               # /login
    └── register.html            # /register
```

---

## Routes & API Overview

### Pages
| Route | Auth | Purpose |
|---|---|---|
| `/` | Public | Home page with name generator, Host & Arena entry |
| `/join` | Public | Distraction-free QR join-only view |
| `/waiting` | Public | Live waiting room synced over SSE |
| `/quiz` | Public | Solo quiz (`?mode=live` for host-paced live play) |
| `/global` | Public | Global Arena public quiz directory |
| `/leaderboard` | Public | Live animated podium & standings |
| `/login`, `/register` | Public | Host authentication |
| `/library` | Host | Manage, search, filter, create, edit, and share quizzes |
| `/dashboard`, `/host` | Host | Lobby control, QR code modal, quiz builder |
| `/quiz_presenter` | Host | Fullscreen projector view with `⚙️ Controls` modal |
| `/profile` | Host | Account details, stats, password update |

### Key API Endpoints
- `GET /api/events` — Real-time Server-Sent Events stream (`lobby` state)
- `GET /api/lobby` — Current public lobby snapshot (never leaks `joinPin`)
- `GET /api/generate-name` — Random handle + emoji avatar
- `POST /api/players/join` — Join/deduplicate player (checks `allowLateJoin` & `joinPin`)
- `POST /api/players/answer` — Server-side grading & per-question score deduplication
- `GET /api/quiz/active` — Active quiz payload (strips `correctIndex`)
- `GET /api/global-quizzes` — Publicly shared quizzes & attempt totals
- `GET / POST / PUT / DELETE /api/quizzes` — Owner-scoped quiz CRUD & bulk delete
- `GET /api/host/settings` — Host-only settings (includes current `joinPin`)
- `POST /api/host/status` — Update live game state & host toggles
- `POST /api/host/question` — Atomically advance question & reset `answeredPlayerIds`
- `POST /api/host/reveal` — Host-only endpoint returning `correctIndex`
- `POST /api/host/reset` — Reset scores/progress (optionally clear connected players)
- `GET / POST / DELETE /api/profile` & `POST /api/profile/password` — Profile management

---

## Local Development

Requires **Node.js `>= 20`**. Without `FIRESTORE_ENABLED=true`, the server automatically stores `users`, `quizzes`, and `sessions` locally in `data/store.json`.

```bash
npm install
npm start
# Open http://localhost:3000
```

### Environment Variables
| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Server port (`8080` in Cloud Run container) |
| `FIRESTORE_ENABLED` | `false` | Set to `true` to persist data in Google Cloud Firestore |

---

## Deployment (Google Cloud Run + Firestore)

The app is deployed as a **single long-lived Cloud Run instance** (`--max-instances 1`) so all SSE streams and live lobby state stay synchronized, configured for **300–500 simultaneous players**:

- **Service**: `quiz-master` (`asia-south1`, project `quizmaster-live-vk26`)
- **Concurrency**: `500` | **Memory**: `1Gi` | **Timeout**: `3600s`
- **Database**: Native Firestore (`(default)` in `asia-south1`, collection `quizmaster`)

### Manual Deploy
```bash
gcloud run deploy quiz-master \
  --source . \
  --project quizmaster-live-vk26 \
  --region asia-south1 \
  --allow-unauthenticated \
  --max-instances 1 \
  --concurrency 500 \
  --memory 1Gi \
  --timeout 3600 \
  --port 8080 \
  --set-env-vars FIRESTORE_ENABLED=true
```

### CI/CD (GitHub Actions)
Pushing to `main` automatically deploys via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) using the repository secret **`GCP_SA_KEY`**.

---

## Security & Scaling Notes
- Passwords hashed with `crypto.scryptSync` + random salt and verified with `crypto.timingSafeEqual`.
- Sessions stored as `HttpOnly; SameSite=Lax` cookies and persisted in Firestore / `data/store.json`.
- Owner checks (`quiz.owner === session.username`) enforced on all quiz edit/toggle/delete endpoints.
- Scaling past ~1,000 simultaneous players? Move `activeGame`/`players` and SSE fan-out to **Redis** so `--max-instances` can scale beyond `1`.
