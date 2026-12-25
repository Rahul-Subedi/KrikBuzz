import { useEffect, useRef, useState, useCallback } from 'react';
import { API_BASE, WS_BASE, apiFetch } from '../api';

const CACHE_KEY = 'kb_offline_cache';

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache(match, balls) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ match, balls: (balls || []).slice(-25), ts: Date.now() })
    );
  } catch {
    // ignore quota errors
  }
}

export function useMatchStream(matchId = 'demo') {
  const cached = useRef(readCache());
  const [match, setMatch] = useState(() => cached.current?.match || null);
  const [balls, setBalls] = useState(() => cached.current?.balls || []);
  const [chatMessages, setChatMessages] = useState([]);
  const [status, setStatus] = useState('connecting'); // connecting | live | reconnecting | offline
  const [loading, setLoading] = useState(() => !cached.current?.match);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState(null);
  const [scoredEvent, setScoredEvent] = useState(0);
  const [pollEvent, setPollEvent] = useState(0);
  const [momentAlert, setMomentAlert] = useState(null); // { label, text, seq }

  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);
  const reconnectTimer = useRef(null);
  const retryCountRef = useRef(0);
  const alertTimer = useRef(null);

  // Persist latest scorecard & recent balls for offline viewing
  useEffect(() => {
    if (match) writeCache(match, balls);
  }, [match, balls]);

  const appendBall = useCallback((ball) => {
    if (!ball || typeof ball.seq !== 'number') return;
    setBalls((prev) => {
      if (prev.some((b) => b.seq === ball.seq)) {
        return prev;
      }
      const next = [...prev, ball].sort((a, b) => a.seq - b.seq);
      return next.slice(-150);
    });
    if (ball.seq > lastSeqRef.current) {
      lastSeqRef.current = ball.seq;
    }
  }, []);

  const refreshMatch = useCallback(async () => {
    try {
      const data = await apiFetch(`/api/matches/${matchId}`);
      setMatch(data.match);
    } catch {
      // handled by initial loader/WS
    }
  }, [matchId]);

  useEffect(() => {
    let cancelled = false;
    lastSeqRef.current = 0;
    retryCountRef.current = 0;

    async function loadInitial() {
      setLoading(true);
      setError('');
      try {
        const [matchData, ballsData, chatData] = await Promise.all([
          apiFetch(`/api/matches/${matchId}`),
          apiFetch(`/api/matches/${matchId}/balls?limit=60`),
          apiFetch(`/api/matches/${matchId}/chat`),
        ]);
        if (cancelled) return;
        setMatch(matchData.match);
        const list = ballsData.balls || [];
        setBalls(list);
        const latestSeq =
          list.length > 0
            ? list[list.length - 1].seq
            : matchData.match?.lastSeq || 0;
        lastSeqRef.current = latestSeq;
        setChatMessages(chatData.messages || []);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Offline — showing cached scorecard');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    function connectWs() {
      if (cancelled) return;
      clearTimeout(reconnectTimer.current);

      if (wsRef.current) {
        const prev = wsRef.current;
        wsRef.current = null;
        prev.onopen = null;
        prev.onmessage = null;
        prev.onclose = null;
        prev.onerror = null;
        try {
          prev.close();
        } catch {
          // ignore
        }
      }

      setStatus(retryCountRef.current > 0 ? 'reconnecting' : 'connecting');
      const url = `${WS_BASE}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled || wsRef.current !== ws) return;
        retryCountRef.current = 0;
        setStatus('live');
        setError('');
      };

      ws.onmessage = (event) => {
        if (cancelled || wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ball' && msg.ball) {
            appendBall(msg.ball);
            // Flash banner & optional browser notification for live W / 6 / 4
            if (!msg.replayed && ['W', '6', '4'].includes(msg.ball.label)) {
              const title =
                msg.ball.label === 'W'
                  ? `WICKET! ${msg.ball.batter} is out`
                  : msg.ball.label === '6'
                    ? `SIX! ${msg.ball.batter} clears the ropes`
                    : `FOUR! ${msg.ball.batter} finds the boundary`;
              setMomentAlert({ label: msg.ball.label, text: title, seq: msg.seq });
              clearTimeout(alertTimer.current);
              alertTimer.current = setTimeout(() => setMomentAlert(null), 2600);

              if (
                msg.ball.label === 'W' &&
                localStorage.getItem('kb_alerts') === 'on' &&
                typeof Notification !== 'undefined' &&
                Notification.permission === 'granted'
              ) {
                try {
                  new Notification('🏏 Krikbuzz Live — WICKET!', {
                    body: `${msg.ball.bowler} dismisses ${msg.ball.batter} (${msg.ball.wicketType || 'out'}). Score: ${msg.ball.scoreSnapshot?.runs}/${msg.ball.scoreSnapshot?.wickets}`,
                  });
                } catch {
                  // ignore notification errors in restricted contexts
                }
              }
            }
            if (msg.scoreboard) {
              setMatch((prev) => {
                const legalBalls = msg.scoreboard.legalBalls ?? prev?.legalBalls ?? 0;
                const currentOver = Math.floor(legalBalls / 6) + 1;
                return {
                  ...(prev || { matchId, id: matchId }),
                  ...msg.scoreboard,
                  currentOver,
                  nextPredictOver: legalBalls % 6 > 0 ? currentOver + 1 : currentOver,
                  lastSeq: msg.seq,
                };
              });
            }
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
            );
          } else if (msg.type === 'chat' && msg.message) {
            setChatMessages((prev) => {
              if (prev.some((m) => m._id && m._id === msg.message._id)) return prev;
              return [...prev, msg.message].slice(-100);
            });
          } else if (msg.type === 'predictions_scored') {
            setScoredEvent((n) => n + 1);
          } else if (msg.type === 'poll_update') {
            setPollEvent((n) => n + 1);
          } else if (msg.type === 'innings_summary') {
            setSummary({ lines: msg.summary || [], result: msg.result || '' });
            if (!cancelled) refreshMatch();
          } else if (msg.type === 'match_state' && msg.match) {
            setMatch((prev) => ({ ...(prev || {}), ...msg.match }));
            setBalls([]);
            setSummary(null);
          } else if (msg.type === 'simulator_state') {
            setMatch((prev) =>
              prev ? { ...prev, simulatorRunning: Boolean(msg.running) } : prev
            );
          }
        } catch {
          // ignore malformed payload
        }
      };

      ws.onclose = () => {
        if (cancelled || wsRef.current !== ws) return;
        wsRef.current = null;
        setStatus('offline');
        retryCountRef.current += 1;
        const delay = Math.min(1000 * 2 ** (retryCountRef.current - 1), 8000);
        reconnectTimer.current = setTimeout(connectWs, delay);
      };

      ws.onerror = () => {
        if (cancelled || wsRef.current !== ws) return;
        ws.close();
      };
    }

    loadInitial().then(() => {
      if (!cancelled) connectWs();
    });

    return () => {
      cancelled = true;
      clearTimeout(reconnectTimer.current);
      clearTimeout(alertTimer.current);
      if (wsRef.current) {
        const current = wsRef.current;
        wsRef.current = null;
        current.onopen = null;
        current.onmessage = null;
        current.onclose = null;
        current.onerror = null;
        try {
          current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [matchId, appendBall, refreshMatch]);

  return {
    match,
    balls,
    chatMessages,
    status,
    loading,
    error,
    summary,
    scoredEvent,
    pollEvent,
    momentAlert,
    refreshMatch,
    apiBase: API_BASE,
  };
}
