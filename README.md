# 🏏 Krikbuzz Live

A real-time, mobile-first **cricket match centre with grounded AI commentary, Q&A, over predictions, fan chat, and offline PWA support**.

Built by **Rahul Subedi** · NIT Durgapur 2028

> Deep-dive diagrams, SOLID/LLD decisions, and 100k-fan scaling blueprint: **[ARCHITECTURE.md](./ARCHITECTURE.md)**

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

## Tests & Quality Checks

```bash
# Unit tests (no running server required)
npm --prefix server test

# Live contract + 50-client WS fan-out & reconnect replay test
# (requires server running on http://localhost:5001)
npm --prefix server run test:contract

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
