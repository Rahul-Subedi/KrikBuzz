# 🏏 Krikbuzz Live

A real-time, mobile-first **cricket match centre with grounded AI commentary, Q&A, over predictions, fan chat, and offline PWA support**.

Built by **Rahul Subedi** · NIT Durgapur 2028

- **Live App (Vercel):** https://krik-buzz-rust.vercel.app
- **Live API (Render):** https://krikbuzz-h22o.onrender.com/api/health
- **Architecture & LLD:** [ARCHITECTURE.md](./ARCHITECTURE.md)

---

## Key Features

- **Real-Time Live Scoreboard & Feed (`<200ms` for 50 clients):** WebSocket fan-out at `/ws` with a 200-ball in-memory ring buffer and ordered reconnect replay (`since=<lastSeq>`).
- **Authentic Cricket Engine:** 15-player squads (`IND` & `AUS`, Playing XI + Bench), real two-batter strike rotation (`1`/`3` runs and end-of-over swap), `🏏` striker indicator, separated extras (`WD`/`NB`), legal-ball overs, CRR, and live win probability.
- **Predictions, Admin Polls & Leaderboard:** Fans predict next-over buckets (`0-5`, `6-10`, `11+`), locked when the over starts, scored `10 / 3 / 0`. Admins create live custom polls and control the simulator instead of predicting.
- **Moderated Realtime Fan Chat:** Per-match live chat with sliding-window rate limiting (`5 messages / 10s` → HTTP `429`) and abuse moderation (HTTP `422`).
- **Grounded AI Features:** Non-blocking, witty ball-by-ball commentary, 3-highlight innings summaries, and grounded **"Ask the match"** Q&A (with Voice input) powered by Gemini with deterministic fallback.
- **Multi-Theme Responsive PWA:** Seamless Phone / Tablet / Desktop (independent dual-scroll columns) UI with **Dark, Light, Stadium & Gold** themes, offline scorecard caching, and browser wicket notifications.

---

## Project Structure

```text
KrikBuzz/
├── ARCHITECTURE.md           # System design, Mermaid diagrams, SOLID/LLD, 100k scaling
├── server/
│   ├── .env.example          # Environment template (copy to .env)
│   ├── src/
│   │   ├── config/           # env.js (fail-fast validation), db.js
│   │   ├── middleware/       # auth.js (JWT + RBAC), errorHandler.js (security headers, 404/500)
│   │   ├── models/           # User, Match, Ball, Prediction, Poll, ChatMessage
│   │   ├── routes/           # auth.js, matches.js
│   │   ├── services/         # scoring.js, squads.js, ai.js, wsHub.js, simulator.js
│   │   └── index.js          # App bootstrap + graceful shutdown (SIGTERM/SIGINT)
│   └── tests/
│       ├── scoring.test.js   # Unit tests (overs, CRR, scoring, AI grounding, moderation)
│       └── contract.test.js  # Live API + 50-client WS fan-out + replay verification
└── client/
    ├── .env.example          # VITE_API_URL template (copy to .env)
    ├── public/               # manifest.json, sw.js (PWA offline shell)
    └── src/
        ├── api.js            # Shared REST/WS client helper
        ├── context/          # AuthContext.jsx
        ├── hooks/            # useMatchStream.js (WS replay, offline cache, wicket alerts)
        ├── components/       # AuthModal, SquadTab, PredictTab, ChatTab, AskTab
        ├── index.css         # Tailwind v4 + 4 theme overrides
        └── App.jsx           # Responsive layout + sticky live scoreboard
```

---

## Quick Start (Local)

```bash
# 1. Backend
cd server
cp .env.example .env      # fill MONGO_URI, JWT_SECRET, ADMIN_*, optional GEMINI_API_KEY
npm install
npm run dev               # http://localhost:5001

# 2. Frontend (new terminal)
cd client
cp .env.example .env      # VITE_API_URL=http://localhost:5001
npm install
npm run dev               # http://localhost:5173
```

---

## Required API Contract

| Method | Endpoint | Auth | Response / Notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (forces `fan`) |
| `POST` | `/api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET` | `/api/matches` | Public | `{ matches: [...] }` (includes always-live `demo`) |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` (ascending `seq > since`) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | `{ type: "ball", seq: <int>, ... }` (replay before live) |
| `POST` | `/api/matches/:id/predictions` | Fan | `{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }` |
| `GET` | `/api/matches/:id/leaderboard` | Public | `{ leaderboard: [...] }` (`10` exact, `3` adjacent, `0` miss) |
| `POST` | `/api/matches/:id/chat` | Auth | `{ text }` (`429` at >5/10s, `422` moderation) |
| `POST` | `/api/matches/:id/ask` | Public | `{ question }` → `{ answer: "..." }` |
| `POST` | `/api/matches/:id/simulate` | Admin | Advances 1 ball (`403` for fans) |

Additional endpoints: `GET /api/matches/:id/scorecard`, `GET/POST /api/matches/:id/polls`, `POST /api/matches/:id/polls/:pollId/vote`, `POST /api/matches/:id/simulator` (admin start/pause/reset).

---

## Test Logins & Quick Evaluation Guide (for Judges & Testers)

| Role | Email | Password | What to test |
| --- | --- | --- | --- |
| **Admin** | `admin@krikbuzz.live` | `Admin@1234` | Pause/Resume/Restart simulator, `+ Bowl`, create live polls, blocked from predicting (`403`) |
| **Fan** | Sign up with any email (e.g. `fan@test.com`) | Any 6+ char password | Over predictions (`10/3/0`), live poll voting, realtime chat (`429` / `422`), Voice + text Ask AI |

> Note: Public sign-ups are always forced to the `fan` role on the server. The admin account above is seeded automatically on server startup via `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

### Quick 60-Second Feature Walkthrough for Judges
1. **Live Feed & Strike Rotation:** Open the app — `IND vs AUS` (`demo`) bowls every **3 seconds** with witty grounded commentary, `🏏` striker indicator, and real two-batter rotation.
2. **Reconnect Replay:** Disconnect Wi-Fi for ~10s (badge turns **Offline**), reconnect → turns **Live** and replays every missed ball in exact `seq` order.
3. **Predictions & Admin Polls:** Log in as a **Fan** → `Predict` tab to pick next over's runs bucket (`0-5`, `6-10`, `11+`). Log in as **Admin** to publish custom live polls and control the simulator.
4. **Chat Guardrails:** Send 6 messages within 10s → **HTTP `429`**. Send abusive text → **HTTP `422`**.
5. **Grounded AI Q&A:** Open `Ask AI` (or click `🎤` Voice Ask) → ask *"Who is the top scorer?"* (answers from DB) vs *"What is the weather?"* (refuses instead of hallucinating).
6. **Bonus Polish:** Click **`🔔`** (top-right) for native browser wicket alerts, toggle the **4 themes** (`Dark / Light / Stadium / Gold`), and inspect `Squad` tab for the **15-player squads + Over-by-Over Runs Chart**.

---

## Feature Status

| Requirement | Feature | Status |
| --- | --- | --- |
| **M1** | Auth & RBAC (`fan` / `admin` enforced server-side) | ✅ Complete |
| **M2** | Sequenced ball feed, legal-ball overs, CRR, 15-player squads, real strike rotation | ✅ Complete |
| **M3** | WebSocket fan-out (`<200ms` for 50 clients) + ordered reconnect replay | ✅ Complete |
| **M4** | Over predictions (`0-5`, `6-10`, `11+`), locking, `10/3/0` scoring, leaderboard + admin polls | ✅ Complete |
| **M5** | Realtime fan chat, `5 msgs / 10s` rate limit (`429`), abuse moderation (`422`) | ✅ Complete |
| **M6** | Grounded non-blocking AI commentary + "Ask the match" Q&A with refusal guardrails | ✅ Complete |
| **M7** | Responsive Phone/Tablet/Desktop UI, 4 themes, loading/empty/error states, ARIA basics | ✅ Complete |
| **G1** | Multi-instance WS hub with Redis pub/sub | 📋 Design documented in `ARCHITECTURE.md` |
| **G2** | AI innings summary with 3 highlights | ✅ Complete |
| **Bonus** | Browser wicket alerts (`W`/`4`/`6` flash banner), PWA offline scorecard cache, Voice Ask, Win Probability bar, Over-by-Over Runs chart | ✅ Complete |

---

## AI Usage Log

### Runtime AI (Inside the App)
- **Ball-by-ball commentary** (`services/ai.js → generateCommentary`): Uses Gemini (`gemini-2.0-flash`, configurable) asynchronously so it never blocks live WebSocket delivery. Falls back to rotating grounded templates on timeout or missing key.
- **Chat moderation** (`services/ai.js → moderateMessage`): Fast local pattern filter followed by optional Gemini `ALLOW`/`BLOCK` classification; returns HTTP `422` when blocked.
- **"Ask the match" Q&A** (`services/ai.js → answerMatchQuestion`): Receives only structured JSON from `computeMatchStats()` (`temperature: 0.2`), refuses out-of-scope questions, and never invents numbers.
- **Innings summary** (`services/ai.js → generateInningsSummary`): Produces 3 grounded highlights at innings end.

### Development AI Assistance
- AI coding assistance was used iteratively for boilerplate scaffolding, debugging (e.g., React StrictMode WebSocket cleanup, MongoDB `cycle` scoping, ring-buffer replay optimization), and documentation structure.
- Every endpoint, schema, scoring rule, WebSocket replay buffer, and guardrail was reviewed, tested with automated unit + 50-client contract tests, and verified end-to-end locally.

---

## Tests & Quality Checks

```bash
# Unit tests (no running server required)
npm --prefix server test

# Live contract + 50-client WS fan-out & reconnect replay test
# (requires server running on http://localhost:5001)
ADMIN_PASSWORD=<your-admin-password> npm --prefix server run test:contract

# Client build & lint
npm --prefix client run build
npm --prefix client run lint
```

**Latest verified contract run:**
- `50-client WS fan-out`: **`197ms` max latency** (`< 1000ms` target)
- `Reconnect replay`: **`1208 → 1209 → 1210`** strictly ordered

---

## Deployment

### Backend (`server/`) — Render / Railway
- **Root Directory:** `server`
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Environment Variables:** `PORT`, `NODE_ENV=production`, `MONGO_URI`, `JWT_SECRET` (strong random), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY` (optional), `CORS_ORIGIN=https://<your-vercel-app>.vercel.app`
- Ensure MongoDB Atlas **Network Access** allows `0.0.0.0/0`.

### Frontend (`client/`) — Vercel
- **Root Directory:** `client`
- **Framework:** Vite
- **Environment Variable:** `VITE_API_URL=https://<your-backend-url>`
