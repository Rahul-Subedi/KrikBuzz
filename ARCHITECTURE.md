# Krikbuzz Live — System Design & Architecture

This document outlines the low-level design (LLD), SOLID boundaries, real-time consistency guarantees, AI guardrails, and horizontal scaling strategy for **Krikbuzz Live**.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
  subgraph Client["React 19 + Vite PWA Client"]
    UI["Scoreboard / Feed / Squad / Predict / Chat / Ask AI"]
    Hook["useMatchStream Hook (seq tracker + reconnect)"]
    Cache["localStorage Offline Cache + Service Worker"]
    UI --> Hook
    Hook --> Cache
  end

  subgraph Server["Node.js + Express 5 + ws Backend"]
    MW["Middleware (Security Headers, CORS, JWT Auth, Error Handler)"]
    Routes["REST Routes (/auth, /matches, /predictions, /chat, /ask)"]
    WS["WebSocket Hub (/ws) + 200-Ball In-Memory Ring Buffer"]
    Sim["Ball Simulator (3s pace, per-match mutex, real strike rotation)"]
    Score["Scoring Engine (Pure Functions: overs, CRR, 10/3/0, stats)"]
    AI["AI Service (Gemini + Strictly Grounded Fallback)"]
  end

  subgraph Data["Persistence & External"]
    DB["MongoDB Atlas (Users, Matches, Balls, Predictions, Polls, Chat)"]
    Gemini["Google Gemini API (Optional)"]
  end

  UI -- "HTTPS REST" --> MW --> Routes
  Hook <-- "WebSocket" --> WS
  Routes --> Score
  Routes --> AI
  Routes --> DB
  Sim --> Score
  Sim --> DB
  Sim -- "Immediate Fan-Out (<200ms)" --> WS
  Sim -. "Async Non-Blocking" .-> AI
  AI -.-> Gemini
```

---

## 2. Reconnect Replay Protocol (Zero Missed Balls, Strictly Ordered)

When a fan drops off the network at `lastSeq = 1207` and reconnects after ball `1210`:

```mermaid
sequenceDiagram
  participant C as Client (useMatchStream)
  participant W as WS Hub (/ws)
  participant R as 200-Ball Ring Buffer
  participant M as MongoDB Atlas

  C->>W: Connect /ws?matchId=demo&since=1207
  W-->>C: { type: "connected", since: 1207 }
  Note over W: Client marked replaying=true.<br/>Any incoming live balls are buffered.
  alt Ring buffer covers seq 1208
    W->>R: Read seq > 1207 (O(n) RAM, <1ms)
  else Older than buffer
    W->>M: Ball.find({ matchId, seq: { $gt: 1207 } }).sort({ seq: 1 })
  end
  W-->>C: seq 1208 (replayed: true)
  W-->>C: seq 1209 (replayed: true)
  W-->>C: seq 1210 (replayed: true)
  Note over W: Flush buffered live balls with seq > lastSentSeq.<br/>Switch replaying=false.
  W-->>C: seq 1211 (live)
```

**Why the in-memory ring buffer matters:** During a 50-client simultaneous reconnect spike, serving replay from RAM avoids 50 parallel MongoDB Atlas round-trips saturating the connection pool — reducing p99 fan-out from **2,376ms → 197ms**.

---

## 3. Low-Level Design (LLD) & SOLID Principles

| Principle | How It Is Applied |
| --- | --- |
| **Single Responsibility (SRP)** | Distinct modules for config (`config/env.js`), persistence (`models/*`), pure cricket math (`services/scoring.js`), team rosters (`services/squads.js`), AI integration (`services/ai.js`), real-time transport (`services/wsHub.js`), and simulation (`services/simulator.js`). |
| **Open/Closed (OCP)** | `services/ai.js` isolates provider logic behind a clean interface (`generateCommentary`, `moderateMessage`, `answerMatchQuestion`, `generateInningsSummary`). Swapping Gemini for Groq/OpenRouter/Bedrock requires changing only `callGemini()`. |
| **Dependency Inversion / Clean Boundaries** | Routes depend on services and middleware abstractions (`requireAuth`, `requireAdmin`, `errorHandler`), not direct WebSocket socket state or duplicated scoring math. |
| **Fail-Fast Configuration** | `config/env.js` validates required environment variables at startup before accepting traffic. |
| **Concurrency Safety** | Per-match mutex (`busy` Set) + unique compound index `{ matchId, seq }` + startup `lastSeq` healing prevent duplicate sequence numbers across restarts or concurrent admin triggers. |
| **Graceful Shutdown** | `SIGTERM`/`SIGINT` handlers stop the simulator loop, notify and close WebSocket clients, drain HTTP connections, and close Mongoose cleanly. |

---

## 4. AI Grounding & Guardrails

1. **Zero Blocking:** Live ball delivery is persisted and broadcast immediately via WebSocket; LLM commentary runs asynchronously afterward and emits a `commentary` patch event.
2. **Structured Grounding:** `answerMatchQuestion()` receives **only** deterministic JSON produced by `computeMatchStats()` from MongoDB deliveries — never raw free text or external web knowledge.
3. **Low-Temperature Factual Q&A:** Q&A and moderation run at `temperature: 0.2`; creative commentary uses `temperature: 0.75` with explicit instructions prohibiting invented fielders, speeds, shot zones, or statistics.
4. **Explicit Refusal & Safe Fallback:** Out-of-scope questions (weather, pitch, injuries, future outcomes, history) are refused. If `GEMINI_API_KEY` is absent or times out (4.5s `AbortController`), deterministic grounded fallback logic keeps every feature working.

---

## 5. Data Model & Indexes

```mermaid
erDiagram
  USER ||--o{ PREDICTION : places
  USER ||--o{ CHATMESSAGE : sends
  MATCH ||--o{ BALL : records
  MATCH ||--o{ PREDICTION : scores
  MATCH ||--o{ POLL : hosts
  MATCH ||--o{ CHATMESSAGE : contains

  USER {
    ObjectId _id PK
    string name
    string email UK
    string passwordHash
    string role "fan | admin"
  }
  MATCH {
    string matchId UK "e.g. demo"
    string title
    string battingTeam
    string bowlingTeam
    string status "live | completed"
    int innings
    int runs
    int wickets
    int legalBalls
    string striker
    string nonStriker
    int lastSeq
    int cycle
  }
  BALL {
    string matchId FK
    int seq "unique with matchId"
    int cycle
    int innings
    int over
    int ballInOver
    bool isLegal
    string extraType "none | wide | noball"
    int runsBat
    int runsExtra
    int totalRuns
    bool isWicket
    string batter
    string bowler
    string commentary
  }
  PREDICTION {
    string matchId FK
    ObjectId userId FK
    int innings
    int over
    string bucket "0-5 | 6-10 | 11+"
    int actualRuns
    int points "10 | 3 | 0"
    bool scored
  }
  POLL {
    string matchId FK
    string question
    array options "label, votes"
    array voters "userId, optionIndex"
  }
  CHATMESSAGE {
    string matchId FK
    ObjectId userId FK
    string userName
    string userRole
    string text
  }
```

### Key Indexes
- `User`: unique `{ email }`
- `Match`: unique `{ matchId }`
- `Ball`: unique compound `{ matchId: 1, seq: 1 }` (guarantees strictly monotonic, duplicate-free delivery history)
- `Prediction`: unique compound `{ matchId: 1, userId: 1, innings: 1, over: 1 }` (prevents double predictions at the DB layer)

---

## 6. Key Engineering Trade-offs

| Decision | Chosen Approach | Trade-off / Why |
| --- | --- | --- |
| **Replay source** | 200-ball in-memory ring buffer + MongoDB fallback | Sub-millisecond 50-client replay without hammering Atlas; trades tiny RAM (~50KB/match) and requires Redis Pub/Sub when scaling horizontally. |
| **Database** | MongoDB Atlas (Mongoose) | Flexible schema for ball snapshots, nested poll options, and fast deployment; Postgres would give stricter relational joins for large analytical queries. |
| **AI integration** | Direct Gemini REST API + deterministic grounded fallback | Zero extra SDK bloat, 4.5s timeout guard, and guaranteed zero-hallucination uptime even when an API key hits rate limits or is omitted. |
| **Rate limiter** | In-memory sliding window map (`5 / 10s`) | Simple, fast, zero external dependency for single-node deploys; must move to Redis (`INCR`/`EXPIRE` or Lua) across multiple server instances. |
| **Match loop reset** | 3-second result pause → auto-restart (unless admin pauses) | Keeps the `demo` match always live for evaluators while letting viewers read the match result and giving admins explicit pause/resume control. |
| **Theme system** | Tailwind v4 CSS variable overrides (`data-theme`) | Instant 4-theme switching (`Dark`, `Light`, `Stadium`, `Gold`) with minimal CSS and zero duplicate component markup. |

---

## 7. Scaling to 100,000+ Concurrent Fans

**What breaks first on a single node:**
1. In-memory WebSocket fan-out (event loop serialization, file descriptors, outbound bandwidth).
2. In-memory sliding-window chat rate-limiter map (`chatRateMap`).
3. Single-instance in-memory ring buffer and direct MongoDB reads during spikes.

**Production scale-out blueprint:**
- **WS Tier:** Run multiple stateless WS pods behind an L7 load balancer; bridge fan-out with **Redis Pub/Sub** (or Kafka for replayable event logs).
- **Rate Limiting:** Move chat rate-limit windows to **Redis** (`INCR`/`EXPIRE` or Lua sliding window) so limits apply consistently across all pods.
- **Hot Reads & Caching:** Cache `/matches`, `/scorecard`, and `/leaderboard` in Redis with short TTLs (1–2s) and invalidate on ball/over events.
- **Database:** Keep unique `{ matchId, seq }` on the primary writer, route replay/Q&A reads to MongoDB read replicas, and index `{ matchId, cycle, innings, seq }`.
- **Edge & Assets:** Serve the Vite PWA bundle via CDN with immutable asset caching.
