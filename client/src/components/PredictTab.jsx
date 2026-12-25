import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api';
import { useAuth } from '../context/AuthContext';

const BUCKETS = ['0-5', '6-10', '11+'];

export default function PredictTab({ match, scoredEvent, pollEvent, onOpenAuth }) {
  const { user, token } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [leaderboard, setLeaderboard] = useState([]);
  const [myPreds, setMyPreds] = useState([]);
  const [polls, setPolls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Admin poll builder state
  const [question, setQuestion] = useState('');
  const [optionsText, setOptionsText] = useState('Yes, No');

  const matchId = match?.matchId || 'demo';
  const targetInnings = match?.innings || 1;
  const targetOver = match?.nextPredictOver || (match?.currentOver || 1) + 1;
  const canPredict = match?.status === 'live' && targetOver <= (match?.oversLimit || 5);

  const existingForTarget = myPreds.find(
    (p) => p.innings === targetInnings && p.over === targetOver
  );

  const loadData = useCallback(async () => {
    try {
      const [lb, pollRes] = await Promise.all([
        apiFetch(`/api/matches/${matchId}/leaderboard`),
        apiFetch(`/api/matches/${matchId}/polls`),
      ]);
      setLeaderboard(lb.leaderboard || []);
      setPolls(pollRes.polls || []);
      if (token && !isAdmin) {
        const mine = await apiFetch(`/api/matches/${matchId}/predictions`, { token });
        setMyPreds(mine.predictions || []);
      } else {
        setMyPreds([]);
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [matchId, token, isAdmin]);

  useEffect(() => {
    loadData();
  }, [loadData, scoredEvent, pollEvent]);

  const handlePredict = async (bucket) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setErr('');
    setMsg('');
    setSubmitting(true);
    try {
      await apiFetch(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token,
        body: JSON.stringify({ innings: targetInnings, over: targetOver, bucket }),
      });
      setMsg(`Locked in ${bucket} runs for Innings ${targetInnings}, Over ${targetOver}`);
      await loadData();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreatePoll = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    const options = optionsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!question.trim() || options.length < 2) {
      setErr('Enter a question and at least 2 comma-separated options.');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch(`/api/matches/${matchId}/polls`, {
        method: 'POST',
        token,
        body: JSON.stringify({ question: question.trim(), options }),
      });
      setQuestion('');
      setOptionsText('Yes, No');
      setMsg('Poll published live to fans!');
      await loadData();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVote = async (pollId, optionIndex) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setErr('');
    setMsg('');
    setSubmitting(true);
    try {
      await apiFetch(`/api/matches/${matchId}/polls/${pollId}/vote`, {
        method: 'POST',
        token,
        body: JSON.stringify({ optionIndex }),
      });
      await loadData();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {err && <p role="alert" className="text-xs bg-red-500/20 text-red-300 p-2 rounded">{err}</p>}
      {msg && <p className="text-xs bg-emerald-500/20 text-emerald-300 p-2 rounded">{msg}</p>}

      {isAdmin ? (
        /* Admin: Create Prediction Poll (no betting/predicting for admin) */
        <form
          onSubmit={handleCreatePoll}
          className="rounded-xl bg-slate-900 border border-amber-500/30 p-4 space-y-2.5"
        >
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-semibold text-amber-300">Create Prediction Poll</h3>
            <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300">
              Admin
            </span>
          </div>
          <input
            type="text"
            placeholder="e.g. Will a wicket fall this over?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs focus:outline-none focus:border-amber-400"
          />
          <input
            type="text"
            placeholder="Options (comma-separated, e.g. Yes, No)"
            value={optionsText}
            onChange={(e) => setOptionsText(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs focus:outline-none focus:border-amber-400"
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs disabled:opacity-50"
          >
            {submitting ? 'Publishing...' : 'Publish Poll'}
          </button>
        </form>
      ) : (
        /* Fan / Guest: Over Prediction */
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-4">
          <div className="flex justify-between items-center mb-2">
            <h3 className="text-sm font-semibold text-white">Predict Next Over</h3>
            <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-emerald-400">
              Inn {targetInnings} • Over {targetOver}
            </span>
          </div>
          <p className="text-xs text-slate-400 mb-3">
            Exact bucket: <strong className="text-emerald-400">10 pts</strong> • Adjacent:{' '}
            <strong className="text-amber-300">3 pts</strong>
          </p>

          {existingForTarget ? (
            <div className="text-xs bg-slate-800/80 border border-emerald-700/50 rounded-lg p-3 text-slate-200">
              You predicted <strong className="text-emerald-400">{existingForTarget.bucket} runs</strong> for Over {targetOver}. Waiting for over completion...
            </div>
          ) : canPredict ? (
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => (
                <button
                  key={b}
                  disabled={submitting}
                  onClick={() => handlePredict(b)}
                  className="py-2.5 rounded-lg bg-slate-800 border border-slate-700 hover:border-emerald-400 hover:text-emerald-300 text-xs font-semibold transition disabled:opacity-50"
                >
                  {b} runs
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-400">Predictions are closed for this innings.</p>
          )}
        </div>
      )}

      {/* Live Admin Polls */}
      {polls.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Live Polls
          </h3>
          {polls.map((poll) => {
            const myVote = user
              ? poll.voters?.find((v) => String(v.userId) === String(user.id))
              : null;
            const total = poll.totalVotes || 0;
            return (
              <div key={poll._id} className="rounded-xl bg-slate-900 border border-slate-800 p-3.5 space-y-2">
                <div className="flex justify-between items-start gap-2">
                  <p className="text-xs font-semibold text-white">{poll.question}</p>
                  <span className="text-[10px] text-slate-400 shrink-0">{total} vote{total === 1 ? '' : 's'}</span>
                </div>
                <div className="space-y-1.5">
                  {poll.options.map((opt, idx) => {
                    const pct = total > 0 ? Math.round((opt.votes / total) * 100) : 0;
                    const chosen = myVote && myVote.optionIndex === idx;
                    return isAdmin || myVote ? (
                      <div key={idx} className="relative overflow-hidden rounded-lg bg-slate-800 px-3 py-2 text-xs">
                        <div
                          className={`absolute inset-y-0 left-0 ${chosen ? 'bg-emerald-500/30' : 'bg-slate-700/60'}`}
                          style={{ width: `${pct}%` }}
                        />
                        <div className="relative flex justify-between">
                          <span className={chosen ? 'font-semibold text-emerald-300' : 'text-slate-200'}>
                            {opt.label} {chosen && '✓'}
                          </span>
                          <span className="text-slate-300 tabular-nums">{pct}%</span>
                        </div>
                      </div>
                    ) : (
                      <button
                        key={idx}
                        disabled={submitting}
                        onClick={() => handleVote(poll._id, idx)}
                        className="w-full text-left px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 hover:border-emerald-400 text-xs text-slate-200 transition disabled:opacity-50"
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!isAdmin && user && myPreds.length > 0 && (
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">
            Your Recent Predictions
          </h3>
          <div className="space-y-1.5">
            {myPreds.slice(0, 5).map((p) => (
              <div key={p._id} className="flex justify-between text-xs bg-slate-800/60 px-2.5 py-1.5 rounded">
                <span>
                  Inn {p.innings} Ov {p.over}: <strong>{p.bucket}</strong>
                </span>
                {p.scored ? (
                  <span className={p.points === 10 ? 'text-emerald-400' : p.points === 3 ? 'text-amber-300' : 'text-slate-400'}>
                    {p.actualRuns} runs • +{p.points} pts
                  </span>
                ) : (
                  <span className="text-slate-400">Pending</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl bg-slate-900 border border-slate-800 p-4">
        <h3 className="text-sm font-semibold text-white mb-2">Leaderboard</h3>
        {loading ? (
          <p className="text-xs text-slate-400">Loading leaderboard...</p>
        ) : leaderboard.length === 0 ? (
          <p className="text-xs text-slate-400">No scored predictions yet. Be the first on the board!</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {leaderboard.map((row) => (
              <li key={row.userId} className="flex justify-between items-center py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-5 text-slate-400 font-semibold">#{row.rank}</span>
                  <span className="text-slate-100">{row.name}</span>
                </div>
                <span className="font-semibold text-emerald-400">{row.points} pts</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
