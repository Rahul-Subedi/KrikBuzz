import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = process.env.API_URL || 'http://localhost:5001';
const WS_BASE = BASE.replace(/^http/, 'ws');

async function req(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function waitForBall(ws, targetSeq, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for seq ${targetSeq}`)), timeoutMs);
    const onMsg = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball' && msg.seq === targetSeq) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(Date.now());
      }
    };
    ws.on('message', onMsg);
  });
}

async function run() {
  console.log(`Testing against ${BASE}`);

  // 1. Health
  const health = await req('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');
  console.log('✓ GET /api/health');

  // 2. Auth: signup fan + login admin
  const fanEmail = `fan_${Date.now()}@test.local`;
  const signup = await req('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Test Fan', email: fanEmail, password: 'Password123' }),
  });
  assert.equal(signup.status, 201);
  assert.ok(signup.data.token);
  assert.equal(signup.data.user.role, 'fan');
  const fanToken = signup.data.token;

  const fanLogin = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: fanEmail, password: 'Password123' }),
  });
  assert.equal(fanLogin.status, 200);
  console.log('✓ Auth signup/login');

  const adminEmail = process.env.ADMIN_EMAIL || 'admin@krikbuzz.live';
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminPassword, 'Set ADMIN_PASSWORD env var to run contract tests');
  const adminLogin = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.role, 'admin');
  const adminToken = adminLogin.data.token;

  // 3. Role enforcement on /simulate
  const fanSim = await req('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
  });
  assert.equal(fanSim.status, 403);
  console.log('✓ Role enforcement (fan blocked from /simulate with 403)');

  // 4. Matches & balls
  const matches = await req('/api/matches');
  assert.equal(matches.status, 200);
  const demo = matches.data.matches.find((m) => m.id === 'demo');
  assert.ok(demo);
  const beforeSeq = demo.lastSeq || 0;
  console.log(`✓ GET /api/matches (demo lastSeq=${beforeSeq})`);

  // 5. Prediction double-submit check
  const predOver = Math.min(demo.nextPredictOver, demo.oversLimit);
  const p1 = await req('/api/matches/demo/predictions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ innings: demo.innings, over: predOver, bucket: '6-10' }),
  });
  if (p1.status === 201) {
    const p2 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: demo.innings, over: predOver, bucket: '0-5' }),
    });
    assert.equal(p2.status, 409);
    console.log('✓ Predictions (created + duplicate rejected with 409)');
  } else {
    console.log(`• Predictions skipped (status ${p1.status}: ${p1.data.error})`);
  }

  // 6. Chat moderation (422) & rate limit (429)
  const mod = await req('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ text: 'you are a fucking idiot' }),
  });
  assert.equal(mod.status, 422);
  console.log('✓ Chat AI moderation (422)');

  const statuses = [];
  for (let i = 0; i < 6; i += 1) {
    const r = await req('/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: `Go team! msg ${i}` }),
    });
    statuses.push(r.status);
  }
  assert.ok(statuses.includes(429), `Expected 429 in ${JSON.stringify(statuses)}`);
  console.log('✓ Chat rate limit (429 after 5 msgs/10s)');

  // 7. Ask the match
  const ask = await req('/api/matches/demo/ask', {
    method: 'POST',
    body: JSON.stringify({ question: 'Who is the top scorer?' }),
  });
  assert.equal(ask.status, 200);
  assert.ok(typeof ask.data.answer === 'string' && ask.data.answer.length > 0);
  console.log('✓ POST /api/matches/demo/ask');

  // 8. 50-client WebSocket fan-out (< 1000ms)
  const clients = [];
  await Promise.all(
    Array.from({ length: 50 }, () => {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${beforeSeq}`);
        const entry = { ws, seen: new Map() };
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'ball' && !entry.seen.has(msg.seq)) {
            entry.seen.set(msg.seq, Date.now());
          }
        });
        ws.once('open', () => {
          clients.push(entry);
          resolve();
        });
        ws.once('error', reject);
      });
    })
  );

  // Trigger a ball as admin and measure fan-out time across all 50 clients
  let sim;
  let t0;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    t0 = Date.now();
    sim = await req('/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (sim.status !== 409) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(sim.status, 201);
  const targetSeq = sim.data.ball.seq;
  const times = await Promise.all(
    clients.map((entry) => {
      if (entry.seen.has(targetSeq)) return Promise.resolve(entry.seen.get(targetSeq));
      return waitForBall(entry.ws, targetSeq);
    })
  );
  const maxLatency = Math.max(...times) - t0;
  clients.forEach((entry) => entry.ws.close());
  assert.ok(maxLatency < 1000, `Expected fan-out < 1000ms, got ${maxLatency}ms`);
  console.log(`✓ 50-client WS fan-out (seq=${targetSeq}, max latency=${maxLatency}ms)`);

  // 9. Reconnect replay check
  if (targetSeq >= 3) {
    const replaySince = targetSeq - 3;
    const replayedSeqs = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${replaySince}`);
      const seen = [];
      const timer = setTimeout(() => {
        ws.close();
        resolve(seen);
      }, 600);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') {
          seen.push(msg.seq);
          if (msg.seq >= targetSeq) {
            clearTimeout(timer);
            ws.close();
            resolve(seen);
          }
        }
      });
      ws.once('error', reject);
    });
    assert.deepEqual(replayedSeqs, [targetSeq - 2, targetSeq - 1, targetSeq]);
    console.log(`✓ Reconnect replay ordered (${replayedSeqs.join(' → ')})`);
  }

  console.log('\nALL CONTRACT TESTS PASSED');
}

run().catch((err) => {
  console.error('CONTRACT TEST FAILED:', err);
  process.exit(1);
});
