import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api';

export default function SquadTab({ match, balls = [] }) {
  const matchId = match?.matchId || 'demo';
  const ballsCount = balls.length;
  const [data, setData] = useState(null);
  const [team, setTeam] = useState(match?.teamA || 'IND');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const loadScorecard = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/matches/${matchId}/scorecard`);
      setData(res);
      setErr('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    loadScorecard();
  }, [loadScorecard, ballsCount, match?.innings, match?.striker, match?.status]);

  if (loading && !data) {
    return <p className="text-xs text-slate-400">Loading scorecard & squads...</p>;
  }
  if (err && !data) {
    return <p role="alert" className="text-xs text-red-300">{err}</p>;
  }

  const batting = data?.batting || [];
  const bowling = data?.bowling || [];
  const extras = data?.extras || { total: 0, wides: 0, noballs: 0 };
  const squads = data?.squads || {};
  const currentSquad = squads[team] || { name: team, playingXI: [], bench: [] };
  const teams = Object.keys(squads);

  // Over-by-over runs breakdown for the current innings
  const overMap = new Map();
  for (const b of balls) {
    if (match && b.innings !== match.innings) continue;
    const ov = b.over || 1;
    const entry = overMap.get(ov) || { over: ov, runs: 0, wickets: 0 };
    entry.runs += b.totalRuns || 0;
    if (b.isWicket) entry.wickets += 1;
    overMap.set(ov, entry);
  }
  const overStats = [...overMap.values()].sort((a, b) => a.over - b.over);
  const maxOverRuns = Math.max(10, ...overStats.map((o) => o.runs));

  return (
    <div className="space-y-4">
      {/* Live Batting Scorecard */}
      <div className="rounded-xl bg-slate-900 border border-slate-800 p-3.5">
        <div className="flex justify-between items-center mb-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
            Batting • {data?.match?.battingTeam || 'IND'}
          </h3>
          <span className="text-[11px] text-slate-400">
            Extras: <strong className="text-slate-200">{extras.total}</strong>{' '}
            ({extras.wides}wd, {extras.noballs}nb)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800 text-left">
                <th className="py-1.5 font-medium">Batter</th>
                <th className="py-1.5 font-medium text-right">R</th>
                <th className="py-1.5 font-medium text-right">B</th>
                <th className="py-1.5 font-medium text-right">4s</th>
                <th className="py-1.5 font-medium text-right">6s</th>
                <th className="py-1.5 font-medium text-right">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {batting.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-3 text-slate-400 text-center">
                    Waiting for batters...
                  </td>
                </tr>
              ) : (
                batting.map((b) => (
                  <tr key={b.name} className={b.isOnStrike ? 'bg-emerald-500/10' : ''}>
                    <td className="py-1.5 pr-2">
                      <div className="flex items-center gap-1">
                        <span className={b.isBatting ? 'text-white font-semibold' : 'text-slate-400'}>
                          {b.name}
                        </span>
                        {b.isOnStrike && (
                          <span title="On strike" aria-label="On strike" className="text-xs">
                            🏏
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {b.out ? 'out' : b.isBatting ? 'not out' : ''}
                      </div>
                    </td>
                    <td className="py-1.5 text-right font-semibold tabular-nums">{b.runs}</td>
                    <td className="py-1.5 text-right text-slate-300 tabular-nums">{b.balls}</td>
                    <td className="py-1.5 text-right text-slate-400 tabular-nums">{b.fours}</td>
                    <td className="py-1.5 text-right text-slate-400 tabular-nums">{b.sixes}</td>
                    <td className="py-1.5 text-right text-slate-400 tabular-nums">{b.strikeRate}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Over-by-Over Runs Chart */}
      {overStats.length > 0 && (
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-3.5">
          <div className="flex justify-between items-center mb-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
              Runs Per Over • Inn {match?.innings || 1}
            </h3>
            <span className="text-[10px] text-red-400">● = wicket</span>
          </div>
          <div className="flex items-end gap-2.5 h-24 pt-2" role="img" aria-label="Over by over runs chart">
            {overStats.map((o) => {
              const heightPct = Math.max(12, Math.round((o.runs / maxOverRuns) * 100));
              return (
                <div key={o.over} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                  <div className="flex items-center gap-0.5 text-[10px] font-bold text-slate-200 tabular-nums">
                    <span>{o.runs}</span>
                    {o.wickets > 0 && (
                      <span className="text-red-400" title={`${o.wickets} wicket(s)`}>
                        {'●'.repeat(Math.min(o.wickets, 3))}
                      </span>
                    )}
                  </div>
                  <div
                    className={`w-full rounded-t-md transition-all duration-300 ${
                      o.wickets > 0 ? 'bg-red-500/80' : 'bg-emerald-500/85'
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                  <span className="text-[10px] text-slate-400 tabular-nums">Ov {o.over}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bowling Figures */}
      {bowling.length > 0 && (
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300 mb-2">
            Bowling • {data?.match?.bowlingTeam || 'AUS'}
          </h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800 text-left">
                <th className="py-1 font-medium">Bowler</th>
                <th className="py-1 font-medium text-right">O</th>
                <th className="py-1 font-medium text-right">R</th>
                <th className="py-1 font-medium text-right">W</th>
                <th className="py-1 font-medium text-right">Eco</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {bowling.map((bw) => (
                <tr key={bw.name} className={bw.name === data?.currentBowler ? 'bg-amber-500/10' : ''}>
                  <td className="py-1.5 text-slate-200">
                    {bw.name}
                    {bw.name === data?.currentBowler && (
                      <span className="ml-1 text-[10px] text-amber-300">●</span>
                    )}
                  </td>
                  <td className="py-1.5 text-right tabular-nums text-slate-300">{bw.overs}</td>
                  <td className="py-1.5 text-right tabular-nums text-slate-300">{bw.runs}</td>
                  <td className="py-1.5 text-right tabular-nums font-semibold text-white">{bw.wickets}</td>
                  <td className="py-1.5 text-right tabular-nums text-slate-400">{bw.economy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 15-Player Squads */}
      <div className="rounded-xl bg-slate-900 border border-slate-800 p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
            15-Player Squads
          </h3>
          <div className="flex gap-1">
            {teams.map((t) => (
              <button
                key={t}
                onClick={() => setTeam(t)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                  team === t
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="text-[11px] font-semibold text-emerald-400 mb-1.5">
            Playing XI ({currentSquad.playingXI.length})
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {currentSquad.playingXI.map((player, idx) => (
              <div
                key={player}
                className="flex items-center gap-1.5 px-2 py-1 rounded bg-slate-800/80 text-xs text-slate-200"
              >
                <span className="text-[10px] text-slate-500 w-4 tabular-nums">{idx + 1}.</span>
                <span className="truncate">{player}</span>
                {player === data?.striker && <span className="text-[11px]">🏏</span>}
              </div>
            ))}
          </div>
        </div>

        <div>
          <p className="text-[11px] font-semibold text-slate-400 mb-1.5">
            Bench / Reserves ({currentSquad.bench.length})
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {currentSquad.bench.map((player, idx) => (
              <div
                key={player}
                className="flex items-center gap-1.5 px-2 py-1 rounded bg-slate-950 border border-slate-800 text-xs text-slate-400"
              >
                <span className="text-[10px] text-slate-600 w-4 tabular-nums">{idx + 12}.</span>
                <span className="truncate">{player}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
