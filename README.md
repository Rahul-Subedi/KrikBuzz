# Krikbuzz Live

Real-time mobile-first cricket match centre with WebSocket replay, over predictions, moderated fan chat, and grounded AI commentary/Q&A.

## Stack
- **Client**: React 19, Vite, Tailwind CSS v4 (PWA-ready + Voice Ask)
- **Server**: Node.js, Express 5, MongoDB (Mongoose), `ws` WebSocket hub
- **AI**: Gemini REST API (when `GEMINI_API_KEY` is set) with deterministic grounded fallback

## Quick Start
```bash
# 1. Backend (runs on http://localhost:5001)
cd server
npm install
npm run dev

# 2. Frontend (runs on http://localhost:5173)
cd client
npm install
npm run dev
```

### Environment Variables
`server/.env`
```env
PORT=5001
MONGO_URI=<your-mongodb-uri>
JWT_SECRET=<strong-secret>
ADMIN_EMAIL=admin@krikbuzz.live
ADMIN_PASSWORD=<admin-password>
GEMINI_API_KEY=<optional-gemini-key>
```

`client/.env`
```env
VITE_API_URL=http://localhost:5001
```

## API Contract
| Method | Endpoint | Notes |
| --- | --- | --- |
| GET | `/api/health` | `{ "status": "ok" }` |
| POST | `/api/auth/signup` | `{ email, password, name }` → `{ token, user }` (always `fan`) |
| POST | `/api/auth/login` | `{ email, password }` → `{ token, user }` |
| GET | `/api/matches` | Lists matches including always-live `demo` |
| GET | `/api/matches/:id/balls?since=<seq>` | Returns `{ balls }` after `seq` in ascending order |
| WS | `/ws?matchId=<id>&since=<seq>` | Replays missed balls in order before live fan-out |
| POST | `/api/matches/:id/predictions` | Auth; `{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }` |
| GET | `/api/matches/:id/leaderboard` | Ranked fan points (`10` exact, `3` adjacent, `0` miss) |
| POST | `/api/matches/:id/chat` | Auth; rate limit 5/10s (`429`), moderation (`422`) |
| POST | `/api/matches/:id/ask` | Grounded match Q&A → `{ answer }` |
| POST | `/api/matches/:id/simulate` | Admin only (`403` for fans) |

## Tests
```bash
# Unit tests (scoring, run rate, grounded Q&A, moderation)
npm --prefix server test

# Live contract + 50-client WebSocket fan-out & reconnect replay test
# (requires server running on http://localhost:5001)
npm --prefix server run test:contract
```

## Walkthrough Notes
- **How a reconnecting fan gets missed balls**: The client tracks `lastSeq` and reconnects to `/ws?matchId=demo&since=<lastSeq>`. The server marks the socket `replaying = true`, buffers any live balls arriving during the MongoDB query, streams missed balls (`seq > since`) in ascending order, flushes buffered balls strictly greater than `lastSentSeq`, and then switches to live fan-out.
- **How we stop the AI from inventing stats**: All commentary and Q&A receive only structured JSON computed from stored MongoDB deliveries (`computeMatchStats`). Out-of-scope questions are refused explicitly, commentary never blocks the live ball broadcast, and deterministic fallback logic guarantees zero hallucinated numbers even without an LLM key.
- **What breaks first at 100,000 fans**: Single-node in-memory WebSocket fan-out (event loop, open file descriptors, outbound bandwidth) and the in-memory chat rate-limit map. Scaling path: Redis pub/sub across horizontal WS nodes, Redis-backed rate limiting, read replicas/caching for `/balls` and `/leaderboard`, and batched async writes.
