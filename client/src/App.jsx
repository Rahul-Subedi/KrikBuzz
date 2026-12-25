import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import AuthModal from './components/AuthModal';
import PredictTab from './components/PredictTab';
import ChatTab from './components/ChatTab';
import AskTab from './components/AskTab';
import SquadTab from './components/SquadTab';
import { useMatchStream } from './hooks/useMatchStream';
import { apiFetch } from './api';

const MOBILE_TABS = ['Feed', 'Squad', 'Predict', 'Chat', 'Ask AI'];
const DESKTOP_TABS = ['Squad', 'Predict', 'Chat', 'Ask AI'];
const THEMES = [
  { id: 'dark', label: 'Dark', icon: '🌙' },
  { id: 'light', label: 'Light', icon: '☀️' },
  { id: 'stadium', label: 'Stadium', icon: '🏟️' },
  { id: 'gold', label: 'Gold', icon: '👑' },
];

function computeLiveBatterLine(balls, innings, batterName) {
  let runs = 0;
  let faced = 0;
  for (const b of balls) {
    if (b.innings !== innings || b.batter !== batterName) continue;
    runs += b.runsBat || 0;
    if (b.isLegal || b.extraType === 'noball') faced += 1;
  }
  return { runs, faced };
}

function ballBadgeClass(label) {
  if (label === 'W') return 'bg-red-600 text-white';
  if (label === '6') return 'bg-emerald-500 text-slate-950';
  if (label === '4') return 'bg-sky-500 text-slate-950';
  if (label === 'WD' || label === 'NB') return 'bg-amber-500 text-slate-950';
  return 'bg-slate-800 text-slate-200';
}

function statusMeta(status) {
  if (status === 'live') return { dot: 'bg-emerald-400', text: 'Live', cls: 'text-emerald-400' };
  if (status === 'reconnecting') return { dot: 'bg-amber-400', text: 'Reconnecting...', cls: 'text-amber-400' };
  if (status === 'offline') return { dot: 'bg-red-400', text: 'Offline', cls: 'text-red-400' };
  return { dot: 'bg-slate-400', text: 'Connecting...', cls: 'text-slate-400' };
}

function computeWinProb(match) {
  if (!match) return { batPct: 50, bowlPct: 50 };
  if (match.status === 'completed') {
    const wonByBat = match.result?.startsWith(match.battingTeam);
    return wonByBat ? { batPct: 100, bowlPct: 0 } : { batPct: 0, bowlPct: 100 };
  }
  const maxBalls = (match.oversLimit || 5) * 6;
  const ballsLeft = Math.max(0, maxBalls - (match.legalBalls || 0));
  const wktsLeft = Math.max(0, 10 - (match.wickets || 0));
  const crr = match.runRate || 0;

  let prob;
  if (match.innings === 2 && match.target) {
    const runsNeeded = Math.max(0, match.target - (match.runs || 0));
    if (runsNeeded <= 0) return { batPct: 100, bowlPct: 0 };
    if (ballsLeft === 0 || wktsLeft === 0) return { batPct: 0, bowlPct: 100 };
    const rrr = (runsNeeded * 6) / ballsLeft;
    const diff = crr - rrr;
    prob = 50 + diff * 5.5 + (wktsLeft - 5) * 4;
  } else {
    // Innings 1: compare current run rate against 8.5 par + wickets in hand
    prob = 50 + (crr - 8.5) * 4.5 + (wktsLeft - 6) * 3.5;
  }
  const batPct = Math.round(Math.min(95, Math.max(5, prob)));
  return { batPct, bowlPct: 100 - batPct };
}

function FeedPanel({ loading, feedBalls, summary }) {
  return (
    <div className="space-y-3">
      {summary && summary.lines?.length > 0 && (
        <div className="p-3.5 rounded-xl bg-emerald-950/50 border border-emerald-700/50 text-xs sm:text-sm space-y-1.5">
          <div className="font-semibold text-emerald-300">
            Innings Summary {summary.result ? `• ${summary.result}` : ''}
          </div>
          <ul className="list-disc list-inside text-slate-200 space-y-0.5 text-xs">
            {summary.lines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {loading ? (
        <p className="text-xs sm:text-sm text-slate-400">Loading live feed...</p>
      ) : feedBalls.length === 0 ? (
        <p className="text-xs sm:text-sm text-slate-400">Waiting for the next delivery...</p>
      ) : (
        <ul className="space-y-2" aria-live="polite">
          {feedBalls.map((b) => (
            <li
              key={b.seq}
              className="flex items-start gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition"
            >
              <span
                className={`shrink-0 w-7 h-7 sm:w-8 sm:h-8 rounded-full text-[11px] sm:text-xs font-bold flex items-center justify-center mt-0.5 ${ballBadgeClass(b.label)}`}
              >
                {b.label}
              </span>
              <div className="min-w-0 flex-1 text-xs sm:text-sm">
                <div className="flex justify-between text-slate-400 mb-0.5 text-xs">
                  <span className="font-semibold text-slate-200 tabular-nums">
                    Inn {b.innings} • {b.over - 1}.{b.ballInOver}
                  </span>
                  <span className="tabular-nums">
                    {b.scoreSnapshot?.runs}/{b.scoreSnapshot?.wickets}
                  </span>
                </div>
                <p className="text-slate-300 leading-snug">{b.commentary}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MainApp() {
  const { user, token, logout } = useAuth();
  const [activeTab, setActiveTab] = useState('Feed');
  const [sideTab, setSideTab] = useState('Squad');
  const [showAuth, setShowAuth] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState('');
  const [theme, setTheme] = useState(() => localStorage.getItem('kb_theme') || 'dark');
  const [alertsOn, setAlertsOn] = useState(() => localStorage.getItem('kb_alerts') === 'on');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('kb_theme', theme);
  }, [theme]);

  const toggleAlerts = async () => {
    if (alertsOn) {
      setAlertsOn(false);
      localStorage.setItem('kb_alerts', 'off');
      return;
    }
    if (typeof Notification === 'undefined') {
      setAlertsOn(true);
      localStorage.setItem('kb_alerts', 'on');
      return;
    }
    const perm = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    const enabled = perm === 'granted';
    setAlertsOn(enabled);
    localStorage.setItem('kb_alerts', enabled ? 'on' : 'off');
    if (enabled) {
      try {
        new Notification('🏏 Krikbuzz Live', {
          body: 'Wicket alerts are ON! You will be notified on every wicket.',
        });
      } catch {
        // ignore notification errors in restricted contexts
      }
    }
  };

  const { match, balls, chatMessages, status, loading, error, summary, scoredEvent, pollEvent, momentAlert, refreshMatch } =
    useMatchStream('demo');

  const meta = statusMeta(status);
  const recent = balls.slice(-6);
  const feedBalls = [...balls].reverse();
  const isCompleted = match?.status === 'completed';
  const simRunning = Boolean(match?.simulatorRunning);
  const winProb = computeWinProb(match);
  const strikerLine = match?.striker
    ? computeLiveBatterLine(balls, match.innings, match.striker)
    : null;
  const nonStrikerLine = match?.nonStriker
    ? computeLiveBatterLine(balls, match.innings, match.nonStriker)
    : null;

  const handleSimulate = async () => {
    if (!token) return;
    setSimError('');
    setSimulating(true);
    try {
      await apiFetch('/api/matches/demo/simulate', { method: 'POST', token });
    } catch (e) {
      setSimError(e.message);
    } finally {
      setSimulating(false);
    }
  };

  const handleSimAction = async (action) => {
    if (!token) return;
    setSimError('');
    setSimulating(true);
    try {
      await apiFetch('/api/matches/demo/simulator', {
        method: 'POST',
        token,
        body: JSON.stringify({ action }),
      });
      await refreshMatch();
    } catch (e) {
      setSimError(e.message);
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-slate-950 text-slate-100 flex flex-col">
      {/* Full-width Header */}
      <header className="shrink-0 bg-slate-900 border-b border-slate-800">
        <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap justify-between items-center gap-2">
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <div className="font-bold text-emerald-400 tracking-tight text-base sm:text-lg">
              🏏 Krikbuzz Live
            </div>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-red-950/50 border border-red-500/60 shadow-sm shadow-red-500/20">
              <span className="text-[10px] sm:text-xs font-extrabold tracking-wide bg-gradient-to-r from-red-300 via-rose-400 to-red-500 bg-clip-text text-transparent">
                Developer - Rahul Subedi, NIT Durgapur 2028
              </span>
            </span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Wicket Alerts Toggle */}
            <button
              onClick={toggleAlerts}
              title={alertsOn ? 'Wicket alerts ON' : 'Enable wicket alerts'}
              aria-label={alertsOn ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              aria-pressed={alertsOn}
              className={`px-2 py-1 rounded-lg border text-xs transition ${
                alertsOn
                  ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-100'
              }`}
            >
              {alertsOn ? '🔔' : '🔕'}
            </button>

            {/* Theme Switcher */}
            <div
              role="group"
              aria-label="Theme switcher"
              className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-800 border border-slate-700"
            >
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTheme(t.id)}
                  title={`${t.label} mode`}
                  aria-label={`${t.label} mode`}
                  aria-pressed={theme === t.id}
                  className={`px-1.5 py-1 rounded-md text-xs transition ${
                    theme === t.id
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {t.icon}
                </button>
              ))}
            </div>

            {user ? (
              <div className="flex items-center gap-2 sm:gap-3 text-xs sm:text-sm">
                <span className="text-slate-300 truncate max-w-[110px] sm:max-w-none">
                  {user.name}{' '}
                  {user.role === 'admin' && <span className="text-amber-400">(Admin)</span>}
                </span>
                <button
                  onClick={logout}
                  className="px-3 py-1.5 bg-slate-800 rounded-lg hover:bg-slate-700 text-xs"
                >
                  Logout
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowAuth(true)}
                className="px-3.5 py-1.5 bg-emerald-600 rounded-lg text-xs sm:text-sm font-semibold hover:bg-emerald-500 text-white"
              >
                Login / Signup
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Sticky Live Scoreboard */}
      <section
        aria-label="Live scoreboard"
        className="sticky top-0 z-20 bg-slate-900/95 backdrop-blur border-b border-slate-800"
      >
        <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="flex justify-between items-center text-xs sm:text-sm text-slate-400 mb-1.5">
            <span>
              {match ? `${match.teamA} vs ${match.teamB} • Inn ${match.innings}` : 'IND vs AUS'}
            </span>
            <span className={`inline-flex items-center gap-1.5 font-medium ${meta.cls}`}>
              <span className={`w-2 h-2 rounded-full ${meta.dot} ${status === 'live' ? 'animate-pulse' : ''}`} />
              {meta.text}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            {/* Score */}
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-xs sm:text-sm font-semibold text-emerald-400">
                {match?.battingTeam || 'IND'}
              </span>
              <span className="text-2xl sm:text-3xl font-bold tabular-nums">
                {match ? `${match.runs}/${match.wickets}` : '0/0'}
              </span>
              <span className="text-sm sm:text-base font-normal text-slate-400 tabular-nums">
                ({match?.overs || '0.0'} ov)
              </span>
              <span className="text-xs sm:text-sm text-slate-300 tabular-nums ml-2">
                CRR: {match?.runRate !== undefined ? match.runRate.toFixed(2) : '0.00'}
              </span>
              {match?.target ? (
                <span className="text-xs sm:text-sm text-amber-300 tabular-nums ml-1">
                  • Target: {match.target}
                </span>
              ) : null}
            </div>

            {/* Recent Balls */}
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5" aria-label="Recent deliveries">
                {recent.length === 0 ? (
                  <span className="text-[11px] text-slate-500">Waiting for first ball...</span>
                ) : (
                  recent.map((b) => (
                    <span
                      key={b.seq}
                      className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full text-[10px] sm:text-[11px] font-bold flex items-center justify-center ${ballBadgeClass(b.label)}`}
                    >
                      {b.label}
                    </span>
                  ))
                )}
              </div>
              {isCompleted && (
                <span className="text-[11px] sm:text-xs font-semibold text-amber-300 ml-1">
                  Match Over
                </span>
              )}
            </div>
          </div>

          {/* Active Batters (with bat icon beside striker) */}
          {match?.striker && match?.nonStriker && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-200">
              <span className="inline-flex items-center gap-1 font-semibold text-white">
                <span aria-label="On strike" title="On strike">🏏</span>
                {match.striker}{' '}
                <span className="text-emerald-400 tabular-nums">
                  {strikerLine?.runs ?? 0}({strikerLine?.faced ?? 0})
                </span>
              </span>
              <span className="inline-flex items-center gap-1 text-slate-300">
                {match.nonStriker}{' '}
                <span className="text-slate-400 tabular-nums">
                  {nonStrikerLine?.runs ?? 0}({nonStrikerLine?.faced ?? 0})
                </span>
              </span>
              {match.currentBowler && (
                <span className="text-[11px] text-amber-300/90">
                  Bowl: {match.currentBowler}
                </span>
              )}
            </div>
          )}

          {/* Live Moment Flash Banner (W / 6 / 4) */}
          {momentAlert && (
            <div
              role="status"
              aria-live="assertive"
              className={`mt-2 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-bold text-center animate-pulse ${
                momentAlert.label === 'W'
                  ? 'bg-red-600 text-white'
                  : momentAlert.label === '6'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-sky-500 text-slate-950'
              }`}
            >
              {momentAlert.text}
            </div>
          )}

          {/* Live Win Probability Bar */}
          {match && (
            <div className="mt-2.5">
              <div className="flex justify-between text-[10px] sm:text-[11px] font-semibold mb-1 tabular-nums">
                <span className="text-emerald-400">
                  {match.battingTeam} {winProb.batPct}%
                </span>
                <span className="text-slate-400 font-normal">Win Probability</span>
                <span className="text-amber-300">
                  {winProb.bowlPct}% {match.bowlingTeam}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden flex">
                <div
                  className="bg-emerald-500 transition-all duration-500"
                  style={{ width: `${winProb.batPct}%` }}
                />
                <div
                  className="bg-amber-500 transition-all duration-500"
                  style={{ width: `${winProb.bowlPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Result Banner */}
          {isCompleted && match?.result && (
            <div className="mt-2.5 px-3 py-2 rounded-lg bg-amber-500/15 border border-amber-500/40 text-xs sm:text-sm font-semibold text-amber-200">
              🏆 {match.result}
            </div>
          )}

          {/* Admin Simulator Controls */}
          {user?.role === 'admin' && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {isCompleted ? (
                <button
                  onClick={() => handleSimAction('reset')}
                  disabled={simulating}
                  className="text-xs px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
                >
                  {simulating ? 'Starting...' : '▶ Start New Match'}
                </button>
              ) : (
                <>
                  <button
                    onClick={() => handleSimAction(simRunning ? 'pause' : 'start')}
                    disabled={simulating}
                    className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 hover:border-emerald-400 disabled:opacity-50"
                  >
                    {simRunning ? '⏸ Pause Sim' : '▶ Resume Sim'}
                  </button>
                  <button
                    onClick={handleSimulate}
                    disabled={simulating}
                    className="text-xs px-3 py-1.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30 disabled:opacity-50"
                  >
                    + Bowl
                  </button>
                  <button
                    onClick={() => handleSimAction('reset')}
                    disabled={simulating}
                    className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700 hover:border-amber-400 disabled:opacity-50"
                  >
                    ↺ Restart
                  </button>
                </>
              )}
            </div>
          )}
          {simError && <p className="text-[11px] text-red-300 mt-1">{simError}</p>}
        </div>
      </section>

      {/* Mobile & Tablet Navigation Tabs (hidden on desktop lg+) */}
      <nav
        role="tablist"
        aria-label="Match sections"
        className="lg:hidden grid grid-cols-5 border-b border-slate-800 bg-slate-900"
      >
        {MOBILE_TABS.map((tab) => (
          <button
            key={tab}
            role="tab"
            aria-selected={activeTab === tab}
            onClick={() => setActiveTab(tab)}
            className={`py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition ${
              activeTab === tab
                ? 'border-emerald-400 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            {tab}
          </button>
        ))}
      </nav>

      {/* Main Content */}
      <main className="flex-1 lg:min-h-0 lg:overflow-hidden w-full max-w-6xl mx-auto px-4 sm:px-6 py-4">
        {error && (
          <div role="alert" className="mb-3 p-3 rounded-lg bg-red-500/20 border border-red-500/30 text-xs sm:text-sm text-red-200">
            {error}
          </div>
        )}

        {/* Mobile & Tablet View (< lg): Single Tabbed Column */}
        <div className="lg:hidden max-w-3xl mx-auto" role="tabpanel">
          {activeTab === 'Feed' && (
            <FeedPanel loading={loading} feedBalls={feedBalls} summary={summary} />
          )}
          {activeTab === 'Squad' && (
            <SquadTab match={match} balls={balls} />
          )}
          {activeTab === 'Predict' && (
            <PredictTab
              match={match}
              scoredEvent={scoredEvent}
              pollEvent={pollEvent}
              onOpenAuth={() => setShowAuth(true)}
            />
          )}
          {activeTab === 'Chat' && (
            <ChatTab
              matchId="demo"
              messages={chatMessages}
              onOpenAuth={() => setShowAuth(true)}
            />
          )}
          {activeTab === 'Ask AI' && <AskTab matchId="demo" />}
        </div>

        {/* Desktop / Laptop View (lg+): 2-Column Independent Scroll Dashboard */}
        <div className="hidden lg:grid lg:grid-cols-12 gap-6 h-full min-h-0">
          <section
            className="lg:col-span-7 flex flex-col min-h-0 h-full"
            aria-label="Ball-by-ball feed"
          >
            <h2 className="shrink-0 text-sm font-semibold text-slate-300 uppercase tracking-wide mb-3">
              Ball-by-Ball Commentary
            </h2>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-2">
              <FeedPanel loading={loading} feedBalls={feedBalls} summary={summary} />
            </div>
          </section>

          <aside className="lg:col-span-5 flex flex-col min-h-0 h-full bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
            <nav
              role="tablist"
              aria-label="Interactive panels"
              className="shrink-0 grid grid-cols-4 border-b border-slate-800 bg-slate-900"
            >
              {DESKTOP_TABS.map((tab) => (
                <button
                  key={tab}
                  role="tab"
                  aria-selected={sideTab === tab}
                  onClick={() => setSideTab(tab)}
                  className={`py-3 text-xs font-semibold border-b-2 transition ${
                    sideTab === tab
                      ? 'border-emerald-400 text-emerald-400'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </nav>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4">
              {sideTab === 'Squad' && (
                <SquadTab match={match} balls={balls} />
              )}
              {sideTab === 'Predict' && (
                <PredictTab
                  match={match}
                  scoredEvent={scoredEvent}
                  pollEvent={pollEvent}
                  onOpenAuth={() => setShowAuth(true)}
                />
              )}
              {sideTab === 'Chat' && (
                <ChatTab
                  matchId="demo"
                  messages={chatMessages}
                  onOpenAuth={() => setShowAuth(true)}
                />
              )}
              {sideTab === 'Ask AI' && <AskTab matchId="demo" />}
            </div>
          </aside>
        </div>
      </main>

      {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
