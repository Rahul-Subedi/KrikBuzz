import { WebSocketServer, WebSocket } from 'ws';
import Ball from '../models/Ball.js';

// Map<matchId, Set<clientState>>
const rooms = new Map();
// Small in-memory ring buffer per match so 50+ reconnecting clients replay in <1ms without saturating MongoDB
const recentBallsCache = new Map(); // Map<matchId, Array<ballMessage>>
const MAX_CACHED_BALLS = 200;

function cacheBall(matchId, message) {
  if (message.type !== 'ball' || typeof message.seq !== 'number') return;
  let arr = recentBallsCache.get(matchId);
  if (!arr) {
    arr = [];
    recentBallsCache.set(matchId, arr);
  }
  if (arr.length > 0 && arr[arr.length - 1].seq >= message.seq) return;
  arr.push(message);
  if (arr.length > MAX_CACHED_BALLS) {
    arr.shift();
  }
}

function safeSend(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

export function broadcastToMatch(matchId, message) {
  cacheBall(matchId, message);

  const room = rooms.get(matchId);
  if (!room || room.size === 0) return;

  const payload = JSON.stringify(message);
  for (const client of room) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;

    // During catch-up replay, buffer live ball messages so replay always arrives first in order
    if (client.replaying && message.type === 'ball') {
      client.buffer.push(message);
      continue;
    }

    if (message.type === 'ball') {
      if (message.seq <= client.lastSentSeq) continue;
      client.lastSentSeq = message.seq;
    }
    client.ws.send(payload);
  }
}

export function getViewerCount(matchId) {
  const room = rooms.get(matchId);
  return room ? room.size : 0;
}

export function attachWebSocketHub(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (ws, req) => {
    try {
      const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
      const matchId = url.searchParams.get('matchId') || 'demo';
      const sinceParam = url.searchParams.get('since');
      const since = sinceParam !== null && !Number.isNaN(Number(sinceParam)) ? Number(sinceParam) : 0;

      if (!rooms.has(matchId)) rooms.set(matchId, new Set());
      const client = { ws, matchId, replaying: true, buffer: [], lastSentSeq: since };
      rooms.get(matchId).add(client);

      ws.on('close', () => {
        const room = rooms.get(matchId);
        if (room) {
          room.delete(client);
          if (room.size === 0) rooms.delete(matchId);
        }
      });

      ws.on('error', () => {
        const room = rooms.get(matchId);
        if (room) room.delete(client);
      });

      // Notify connected state
      safeSend(ws, { type: 'connected', matchId, since });

      // Fetch missed balls in ascending seq order BEFORE live fan-out.
      // Serve from in-memory ring buffer when it covers `since` so 50+ concurrent reconnects stay sub-second.
      const cached = recentBallsCache.get(matchId);
      const cacheCoversSince =
        cached && cached.length > 0 && cached[0].seq - 1 <= since;

      if (cacheCoversSince) {
        for (const msg of cached) {
          if (ws.readyState !== WebSocket.OPEN) break;
          if (msg.seq <= client.lastSentSeq) continue;
          client.lastSentSeq = msg.seq;
          safeSend(ws, { ...msg, replayed: true });
        }
      } else {
        const missed = await Ball.find({ matchId, seq: { $gt: since } })
          .sort({ seq: 1 })
          .lean();

        for (const b of missed) {
          if (ws.readyState !== WebSocket.OPEN) break;
          if (b.seq <= client.lastSentSeq) continue;
          client.lastSentSeq = b.seq;
          safeSend(ws, {
            type: 'ball',
            matchId,
            seq: b.seq,
            replayed: true,
            ball: b,
            scoreboard: {
              innings: b.innings,
              ...b.scoreSnapshot,
            },
          });
        }
      }

      // Flush buffered live balls with seq > lastSentSeq (strictly ordered, no duplicates)
      client.buffer.sort((a, b) => a.seq - b.seq);
      for (const msg of client.buffer) {
        if (ws.readyState !== WebSocket.OPEN) break;
        if (msg.seq <= client.lastSentSeq) continue;
        client.lastSentSeq = msg.seq;
        safeSend(ws, msg);
      }
      client.buffer = [];
      client.replaying = false;

      // Heartbeat echo for client pings
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'ping') {
            safeSend(ws, { type: 'pong', ts: Date.now() });
          }
        } catch {
          // ignore malformed client messages
        }
      });
    } catch {
      ws.close();
    }
  });

  console.log('WebSocket hub attached at /ws');
  return wss;
}
