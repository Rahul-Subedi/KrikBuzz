import Match from '../models/Match.js';
import Ball from '../models/Ball.js';
import Prediction from '../models/Prediction.js';
import {
  formatOvers,
  calcRunRate,
  scorePrediction,
  computeMatchStats,
} from './scoring.js';
import {
  fallbackCommentary,
  generateCommentary,
  generateInningsSummary,
} from './ai.js';
import { broadcastToMatch } from './wsHub.js';
import { getPlayingXI, getBowlers } from './squads.js';

const TEAM_A = 'IND';
const TEAM_B = 'AUS';
const OVERS_LIMIT = 5; // Fast 5-over innings so demo stays exciting

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'run out'];

// Weighted realistic T20 ball outcomes (includes 3s for odd-run strike rotation)
function rollDelivery() {
  const r = Math.random();
  if (r < 0.26) return { isLegal: true, extraType: 'none', runsBat: 0, runsExtra: 0, isWicket: false, label: '0' };
  if (r < 0.52) return { isLegal: true, extraType: 'none', runsBat: 1, runsExtra: 0, isWicket: false, label: '1' };
  if (r < 0.64) return { isLegal: true, extraType: 'none', runsBat: 2, runsExtra: 0, isWicket: false, label: '2' };
  if (r < 0.68) return { isLegal: true, extraType: 'none', runsBat: 3, runsExtra: 0, isWicket: false, label: '3' };
  if (r < 0.80) return { isLegal: true, extraType: 'none', runsBat: 4, runsExtra: 0, isWicket: false, label: '4' };
  if (r < 0.88) return { isLegal: true, extraType: 'none', runsBat: 6, runsExtra: 0, isWicket: false, label: '6' };
  if (r < 0.92) return { isLegal: false, extraType: 'wide', runsBat: 0, runsExtra: 1, isWicket: false, label: 'WD' };
  if (r < 0.94) return { isLegal: false, extraType: 'noball', runsBat: 1, runsExtra: 1, isWicket: false, label: 'NB' };
  return {
    isLegal: true,
    extraType: 'none',
    runsBat: 0,
    runsExtra: 0,
    isWicket: true,
    wicketType: WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)],
    label: 'W',
  };
}

function initOpeners(match) {
  const xi = getPlayingXI(match.battingTeam);
  match.striker = xi[0];
  match.nonStriker = xi[1];
  match.nextBatterIndex = 2;
}

export async function ensureDemoMatch() {
  let match = await Match.findOne({ matchId: 'demo' });
  if (!match) {
    const xi = getPlayingXI(TEAM_A);
    match = await Match.create({
      matchId: 'demo',
      title: 'IND vs AUS • Live Demo',
      teamA: TEAM_A,
      teamB: TEAM_B,
      battingTeam: TEAM_A,
      bowlingTeam: TEAM_B,
      oversLimit: OVERS_LIMIT,
      status: 'live',
      innings: 1,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      striker: xi[0],
      nonStriker: xi[1],
      nextBatterIndex: 2,
      target: null,
      lastSeq: 0,
      cycle: 1,
    });
  } else if (!match.striker || !match.nonStriker) {
    initOpeners(match);
    await match.save();
  }

  // Heal lastSeq if a previous restart stopped between Ball.create and match.save
  const latestBall = await Ball.findOne({ matchId: 'demo' }).sort({ seq: -1 }).select('seq').lean();
  if (latestBall && latestBall.seq > match.lastSeq) {
    match.lastSeq = latestBall.seq;
    await match.save();
  }
  return match;
}

async function scoreOverPredictions(matchId, cycle, innings, over) {
  const overBalls = await Ball.find({ matchId, cycle, innings, over }).lean();
  const actualRuns = overBalls.reduce((sum, b) => sum + (b.totalRuns || 0), 0);

  const preds = await Prediction.find({ matchId, innings, over, scored: false });
  if (preds.length === 0) return;

  for (const p of preds) {
    const { actualBucket, points } = scorePrediction(p.bucket, actualRuns);
    p.actualRuns = actualRuns;
    p.actualBucket = actualBucket;
    p.points = points;
    p.scored = true;
    await p.save();
  }

  broadcastToMatch(matchId, {
    type: 'predictions_scored',
    matchId,
    innings,
    over,
    actualRuns,
  });
}

// Per-match mutex so concurrent admin/timer triggers never duplicate seq numbers
const busy = new Set();

let loopTimer = null;
let restartTimer = null;
let autoRunning = false;
let adminPaused = false;
const DEFAULT_INTERVAL_MS = 3000;
const POST_MATCH_PAUSE_MS = 3000;

export function isDemoLoopRunning() {
  return autoRunning;
}

export async function resetDemoMatch() {
  clearTimeout(restartTimer);
  restartTimer = null;
  const match = await ensureDemoMatch();
  match.status = 'live';
  match.innings = 1;
  match.battingTeam = match.teamA;
  match.bowlingTeam = match.teamB;
  match.runs = 0;
  match.wickets = 0;
  match.legalBalls = 0;
  initOpeners(match);
  match.target = null;
  match.result = '';
  match.summary = [];
  match.cycle += 1;
  await match.save();

  broadcastToMatch('demo', {
    type: 'match_state',
    match: {
      ...match.toObject(),
      id: match.matchId,
      simulatorRunning: autoRunning,
      currentBowler: getBowlers(match.bowlingTeam)[0],
    },
  });
  return match;
}

export async function simulateNextBall(matchId = 'demo', { fromAuto = false } = {}) {
  if (busy.has(matchId)) return null;
  busy.add(matchId);

  try {
    let match = await Match.findOne({ matchId });
    if (!match) {
      if (matchId === 'demo') {
        match = await ensureDemoMatch();
      } else {
        throw new Error('Match not found');
      }
    }

    // When match ends, keep the result displayed for 3s then auto-restart unless admin paused
    if (match.status === 'completed') {
      if (fromAuto) {
        if (adminPaused) {
          stopDemoLoop();
        } else if (!restartTimer) {
          restartTimer = setTimeout(() => {
            restartTimer = null;
            if (!adminPaused) {
              resetDemoMatch().catch((err) =>
                console.error('Auto-restart error:', err.message)
              );
            }
          }, POST_MATCH_PAUSE_MS);
        }
        return null;
      }
      match.status = 'live';
      match.innings = 1;
      match.battingTeam = match.teamA;
      match.bowlingTeam = match.teamB;
      match.runs = 0;
      match.wickets = 0;
      match.legalBalls = 0;
      initOpeners(match);
      match.target = null;
      match.result = '';
      match.summary = [];
      match.cycle += 1;
      await match.save();
      broadcastToMatch(matchId, {
        type: 'match_state',
        match: {
          ...match.toObject(),
          id: match.matchId,
          simulatorRunning: autoRunning,
          currentBowler: getBowlers(match.bowlingTeam)[0],
        },
      });
    }

    const batList = getPlayingXI(match.battingTeam);
    const bowlList = getBowlers(match.bowlingTeam);
    if (!match.striker || !match.nonStriker) {
      initOpeners(match);
    }

    const over = Math.floor(match.legalBalls / 6) + 1;
    const outcome = rollDelivery();
    const totalRuns = outcome.runsBat + outcome.runsExtra;

    // Batter who actually faces this ball
    const batter = match.striker;
    const bowler = bowlList[(over - 1) % bowlList.length];

    match.runs += totalRuns;
    if (outcome.isWicket) match.wickets += 1;
    if (outcome.isLegal) match.legalBalls += 1;

    const latestBall = await Ball.findOne({ matchId }).sort({ seq: -1 }).select('seq').lean();
    match.lastSeq = Math.max(match.lastSeq || 0, latestBall?.seq || 0) + 1;

    const ballInOver = outcome.isLegal
      ? ((match.legalBalls - 1) % 6) + 1
      : (match.legalBalls % 6) + 1;

    // Apply real cricket wicket & strike rotation rules AFTER the delivery
    if (outcome.isWicket) {
      const nextIdx = match.nextBatterIndex || 2;
      if (nextIdx < batList.length && match.wickets < 10) {
        match.striker = batList[nextIdx];
        match.nextBatterIndex = nextIdx + 1;
      }
    } else if (outcome.runsBat % 2 === 1) {
      // Odd runs off the bat (1 or 3) rotate strike
      const tmp = match.striker;
      match.striker = match.nonStriker;
      match.nonStriker = tmp;
    }

    const overFinished = outcome.isLegal && match.legalBalls > 0 && match.legalBalls % 6 === 0;
    if (overFinished) {
      // End of over swaps striker & non-striker
      const tmp = match.striker;
      match.striker = match.nonStriker;
      match.nonStriker = tmp;
    }

    const scoreSnapshot = {
      runs: match.runs,
      wickets: match.wickets,
      legalBalls: match.legalBalls,
      overs: formatOvers(match.legalBalls),
      runRate: calcRunRate(match.runs, match.legalBalls),
    };

    const ballPayload = {
      matchId,
      seq: match.lastSeq,
      cycle: match.cycle || 1,
      innings: match.innings,
      over,
      ballInOver,
      isLegal: outcome.isLegal,
      extraType: outcome.extraType,
      runsBat: outcome.runsBat,
      runsExtra: outcome.runsExtra,
      totalRuns,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType || '',
      batter,
      bowler,
      label: outcome.label,
      scoreSnapshot,
    };
    ballPayload.commentary = fallbackCommentary(ballPayload);

    const ball = await Ball.create(ballPayload);
    const nextOver = Math.floor(match.legalBalls / 6) + 1;
    const currentBowler = bowlList[(nextOver - 1) % bowlList.length];

    // Broadcast IMMEDIATELY so clients receive every ball in << 1s
    broadcastToMatch(matchId, {
      type: 'ball',
      matchId,
      seq: ball.seq,
      ball: ball.toObject(),
      scoreboard: {
        battingTeam: match.battingTeam,
        bowlingTeam: match.bowlingTeam,
        innings: match.innings,
        target: match.target,
        status: match.status,
        striker: match.striker,
        nonStriker: match.nonStriker,
        currentBowler,
        ...scoreSnapshot,
      },
    });

    // Non-blocking AI commentary upgrade (only when GEMINI_API_KEY is configured)
    if (process.env.GEMINI_API_KEY) {
      generateCommentary(ballPayload)
        .then(async (commentary) => {
          if (commentary && commentary !== ball.commentary) {
            await Ball.updateOne({ _id: ball._id }, { $set: { commentary } });
            broadcastToMatch(matchId, {
              type: 'commentary',
              matchId,
              seq: ball.seq,
              commentary,
            });
          }
        })
        .catch(() => {});
    }

    // Score predictions when an over finishes (6th legal ball)
    if (overFinished) {
      await scoreOverPredictions(matchId, match.cycle || 1, match.innings, over);
    }

    // Check innings / match end
    const maxBalls = match.oversLimit * 6;
    const allOut = match.wickets >= 10;
    const oversDone = match.legalBalls >= maxBalls;
    const targetChased = match.innings === 2 && match.target && match.runs >= match.target;

    if (allOut || oversDone || targetChased) {
      if (!overFinished) {
        await scoreOverPredictions(matchId, match.cycle || 1, match.innings, over);
      }

      const innBalls = await Ball.find({
        matchId,
        cycle: match.cycle || 1,
        innings: match.innings,
      })
        .sort({ seq: 1 })
        .lean();
      const stats = computeMatchStats(match, innBalls);
      const summary = await generateInningsSummary(stats, match.innings);
      match.summary = summary;

      if (match.innings === 1) {
        match.target = match.runs + 1;
        match.innings = 2;
        const prevBat = match.battingTeam;
        match.battingTeam = match.bowlingTeam;
        match.bowlingTeam = prevBat;
        match.runs = 0;
        match.wickets = 0;
        match.legalBalls = 0;
        initOpeners(match);
      } else {
        match.status = 'completed';
        if (match.runs >= (match.target || 0)) {
          match.result = `${match.battingTeam} won by ${10 - match.wickets} wicket(s)`;
        } else if (match.runs === (match.target || 1) - 1) {
          match.result = 'Match tied';
        } else {
          match.result = `${match.bowlingTeam} won by ${(match.target || 0) - 1 - match.runs} run(s)`;
        }
      }

      broadcastToMatch(matchId, {
        type: 'innings_summary',
        matchId,
        summary,
        result: match.result,
      });

      if (match.status === 'completed' && matchId === 'demo' && !adminPaused) {
        clearTimeout(restartTimer);
        restartTimer = setTimeout(() => {
          restartTimer = null;
          if (!adminPaused) {
            resetDemoMatch().catch((err) =>
              console.error('Auto-restart error:', err.message)
            );
          }
        }, POST_MATCH_PAUSE_MS);
      }
    }

    await match.save();
    return ball;
  } finally {
    busy.delete(matchId);
  }
}

export function startDemoLoop(intervalMs = DEFAULT_INTERVAL_MS) {
  adminPaused = false;
  if (loopTimer) return;
  ensureDemoMatch()
    .then(() => {
      if (loopTimer || adminPaused) return;
      autoRunning = true;
      loopTimer = setInterval(() => {
        simulateNextBall('demo', { fromAuto: true }).catch((err) => {
          console.error('Demo simulator error:', err.message);
        });
      }, intervalMs);
      broadcastToMatch('demo', { type: 'simulator_state', running: true });
      console.log(`Demo ball simulator started (every ${intervalMs}ms)`);
    })
    .catch((err) => console.error('Failed to initialize demo match:', err.message));
}

export function stopDemoLoop() {
  adminPaused = true;
  clearTimeout(restartTimer);
  restartTimer = null;
  if (loopTimer) {
    clearInterval(loopTimer);
    loopTimer = null;
  }
  autoRunning = false;
  broadcastToMatch('demo', { type: 'simulator_state', running: false });
}
