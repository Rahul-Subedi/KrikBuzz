import express from 'express';
import Match from '../models/Match.js';
import Ball from '../models/Ball.js';
import Prediction from '../models/Prediction.js';
import ChatMessage from '../models/ChatMessage.js';
import Poll from '../models/Poll.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { BUCKETS, formatOvers, calcRunRate, computeMatchStats } from '../services/scoring.js';
import { moderateMessage, answerMatchQuestion } from '../services/ai.js';
import {
  simulateNextBall,
  startDemoLoop,
  stopDemoLoop,
  resetDemoMatch,
  isDemoLoopRunning,
} from '../services/simulator.js';
import { SQUADS, getBowlers } from '../services/squads.js';
import { broadcastToMatch, getViewerCount } from '../services/wsHub.js';

const router = express.Router();

// In-memory sliding-window rate limiter: max 5 messages per 10 seconds per user
const chatRateMap = new Map(); // Map<userId, number[]>
const CHAT_LIMIT = 5;
const CHAT_WINDOW_MS = 10_000;

function checkChatRateLimit(userId) {
  const now = Date.now();
  const key = String(userId);
  const timestamps = (chatRateMap.get(key) || []).filter((t) => now - t < CHAT_WINDOW_MS);
  if (timestamps.length >= CHAT_LIMIT) {
    chatRateMap.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  chatRateMap.set(key, timestamps);
  return true;
}

function serializeMatch(m) {
  const currentOver = Math.floor(m.legalBalls / 6) + 1;
  const overInProgress = m.legalBalls % 6 > 0 || (m.lastSeq > 0 && m.legalBalls === 0);
  const bowlers = getBowlers(m.bowlingTeam);
  return {
    id: m.matchId,
    matchId: m.matchId,
    title: m.title,
    teamA: m.teamA,
    teamB: m.teamB,
    battingTeam: m.battingTeam,
    bowlingTeam: m.bowlingTeam,
    oversLimit: m.oversLimit,
    status: m.status,
    innings: m.innings,
    runs: m.runs,
    wickets: m.wickets,
    legalBalls: m.legalBalls,
    overs: formatOvers(m.legalBalls),
    runRate: calcRunRate(m.runs, m.legalBalls),
    striker: m.striker || '',
    nonStriker: m.nonStriker || '',
    currentBowler: bowlers[(currentOver - 1) % bowlers.length],
    target: m.target,
    lastSeq: m.lastSeq,
    currentOver,
    nextPredictOver: overInProgress ? currentOver + 1 : currentOver,
    result: m.result,
    summary: m.summary || [],
    viewers: getViewerCount(m.matchId),
    simulatorRunning: m.matchId === 'demo' ? isDemoLoopRunning() : false,
  };
}

// GET /api/matches
router.get('/', async (req, res) => {
  try {
    const matches = await Match.find().sort({ createdAt: 1 }).lean();
    res.json({ matches: matches.map(serializeMatch) });
  } catch {
    res.status(500).json({ error: 'Failed to load matches' });
  }
});

// GET /api/matches/:id
router.get('/:id', async (req, res) => {
  try {
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return res.status(404).json({ error: 'Match not found' });
    res.json({ match: serializeMatch(match) });
  } catch {
    res.status(500).json({ error: 'Failed to load match' });
  }
});

// GET /api/matches/:id/balls?since=<seq>
router.get('/:id/balls', async (req, res) => {
  try {
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const since = req.query.since !== undefined ? Number(req.query.since) : 0;
    const safeSince = Number.isNaN(since) ? 0 : since;
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 0;

    if (limit > 0 && req.query.since === undefined) {
      const latest = await Ball.find({
        matchId: req.params.id,
        cycle: match.cycle || 1,
      })
        .sort({ seq: -1 })
        .limit(Math.min(limit, 200))
        .lean();
      return res.json({ balls: latest.reverse() });
    }

    const balls = await Ball.find({ matchId: req.params.id, seq: { $gt: safeSince } })
      .sort({ seq: 1 })
      .lean();

    res.json({ balls });
  } catch {
    res.status(500).json({ error: 'Failed to load balls' });
  }
});

// GET /api/matches/:id/predictions (user's own predictions)
router.get('/:id/predictions', requireAuth, async (req, res) => {
  try {
    const predictions = await Prediction.find({
      matchId: req.params.id,
      userId: req.user.id,
    })
      .sort({ innings: -1, over: -1 })
      .lean();
    res.json({ predictions });
  } catch {
    res.status(500).json({ error: 'Failed to load predictions' });
  }
});

// POST /api/matches/:id/predictions { innings, over, bucket }
router.post('/:id/predictions', requireAuth, async (req, res) => {
  try {
    if (req.user.role === 'admin') {
      return res.status(403).json({ error: 'Admins manage polls and cannot place predictions' });
    }
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const innings = Number(req.body.innings);
    const over = Number(req.body.over);
    const bucket = String(req.body.bucket || '').trim();

    if (!Number.isInteger(innings) || innings < 1 || innings > 2) {
      return res.status(400).json({ error: 'innings must be 1 or 2' });
    }
    if (!Number.isInteger(over) || over < 1 || over > match.oversLimit) {
      return res.status(400).json({ error: `over must be between 1 and ${match.oversLimit}` });
    }
    if (!BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: 'bucket must be 0-5, 6-10, or 11+' });
    }

    // Lock predictions once the target over has started in the current match cycle
    const currentCycle = match.cycle || 1;
    const overAlreadyStarted =
      match.status === 'completed' ||
      innings < match.innings ||
      (innings === match.innings &&
        (await Ball.exists({ matchId: req.params.id, cycle: currentCycle, innings, over })));

    if (overAlreadyStarted) {
      return res.status(400).json({ error: `Predictions for innings ${innings}, over ${over} are locked` });
    }

    const existing = await Prediction.findOne({
      matchId: req.params.id,
      userId: req.user.id,
      innings,
      over,
    });
    if (existing) {
      return res.status(409).json({ error: 'You already predicted this over' });
    }

    const prediction = await Prediction.create({
      matchId: req.params.id,
      userId: req.user.id,
      userName: req.user.name,
      innings,
      over,
      bucket,
    });

    res.status(201).json({ prediction });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'You already predicted this over' });
    }
    res.status(500).json({ error: 'Failed to save prediction' });
  }
});

// GET /api/matches/:id/leaderboard
router.get('/:id/leaderboard', async (req, res) => {
  try {
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const rows = await Prediction.aggregate([
      { $match: { matchId: req.params.id, scored: true } },
      {
        $group: {
          _id: '$userId',
          name: { $first: '$userName' },
          points: { $sum: '$points' },
          predictions: { $sum: 1 },
          exactHits: { $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] } },
        },
      },
      { $sort: { points: -1, exactHits: -1, name: 1 } },
      { $limit: 50 },
    ]);

    const leaderboard = rows.map((r, i) => ({
      rank: i + 1,
      userId: r._id,
      name: r.name,
      points: r.points,
      predictions: r.predictions,
      exactHits: r.exactHits,
    }));

    res.json({ leaderboard });
  } catch {
    res.status(500).json({ error: 'Failed to load leaderboard' });
  }
});

// GET /api/matches/:id/chat
router.get('/:id/chat', async (req, res) => {
  try {
    const messages = await ChatMessage.find({ matchId: req.params.id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json({ messages: messages.reverse() });
  } catch {
    res.status(500).json({ error: 'Failed to load chat messages' });
  }
});

// POST /api/matches/:id/chat { text }
router.post('/:id/chat', requireAuth, async (req, res) => {
  try {
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const text = String(req.body.text || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'text is required' });
    }
    if (text.length > 300) {
      return res.status(400).json({ error: 'Message too long (max 300 characters)' });
    }

    if (!checkChatRateLimit(req.user.id)) {
      return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
    }

    const mod = await moderateMessage(text);
    if (!mod.allowed) {
      return res.status(422).json({ error: mod.reason || 'Message blocked by moderation' });
    }

    const message = await ChatMessage.create({
      matchId: req.params.id,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text,
    });

    const payload = message.toObject();
    broadcastToMatch(req.params.id, {
      type: 'chat',
      matchId: req.params.id,
      message: payload,
    });

    res.status(201).json({ message: payload });
  } catch {
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// GET /api/matches/:id/scorecard
router.get('/:id/scorecard', async (req, res) => {
  try {
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const balls = await Ball.find({
      matchId: req.params.id,
      cycle: match.cycle || 1,
      innings: match.innings,
    })
      .sort({ seq: 1 })
      .lean();

    const stats = computeMatchStats(match, balls);
    const batMap = new Map(stats.batters.map((b) => [b.name, b]));

    // Ensure both current crease batters always appear (even on 0(0))
    const activeNames = [match.striker, match.nonStriker].filter(Boolean);
    for (const name of activeNames) {
      if (!batMap.has(name)) {
        batMap.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: false });
      }
    }

    const batting = [...batMap.values()].map((b) => ({
      ...b,
      isOnStrike: b.name === match.striker,
      isBatting: activeNames.includes(b.name) && !b.out,
    }));

    const currentOver = Math.floor(match.legalBalls / 6) + 1;
    const bowlers = getBowlers(match.bowlingTeam);
    const currentBowler = bowlers[(currentOver - 1) % bowlers.length];

    res.json({
      match: serializeMatch(match),
      striker: match.striker,
      nonStriker: match.nonStriker,
      currentBowler,
      batting,
      bowling: stats.bowlers,
      extras: {
        total: stats.extras,
        wides: stats.wides,
        noballs: stats.noballs,
      },
      squads: SQUADS,
    });
  } catch {
    res.status(500).json({ error: 'Failed to load scorecard' });
  }
});

// POST /api/matches/:id/ask { question }
router.post('/:id/ask', async (req, res) => {
  try {
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const question = String(req.body.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'question is required' });
    }

    const balls = await Ball.find({
      matchId: req.params.id,
      cycle: match.cycle || 1,
      innings: match.innings,
    })
      .sort({ seq: 1 })
      .lean();
    const stats = computeMatchStats(match, balls);
    const answer = await answerMatchQuestion(question, stats);

    res.json({ answer });
  } catch {
    res.status(500).json({ error: 'Failed to answer question' });
  }
});

// GET /api/matches/:id/polls
router.get('/:id/polls', async (req, res) => {
  try {
    const polls = await Poll.find({ matchId: req.params.id })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.json({
      polls: polls.map((p) => ({
        _id: p._id,
        question: p.question,
        options: p.options,
        totalVotes: p.options.reduce((s, o) => s + (o.votes || 0), 0),
        createdBy: p.createdBy,
        active: p.active,
        voters: p.voters,
      })),
    });
  } catch {
    res.status(500).json({ error: 'Failed to load polls' });
  }
});

// POST /api/matches/:id/polls (admin only) { question, options: string[] }
router.post('/:id/polls', requireAuth, requireAdmin, async (req, res) => {
  try {
    const question = String(req.body.question || '').trim();
    const rawOptions = Array.isArray(req.body.options) ? req.body.options : [];
    const options = rawOptions
      .map((o) => String(o || '').trim())
      .filter(Boolean)
      .slice(0, 6);

    if (!question) {
      return res.status(400).json({ error: 'question is required' });
    }
    if (options.length < 2) {
      return res.status(400).json({ error: 'Provide at least 2 options' });
    }

    const poll = await Poll.create({
      matchId: req.params.id,
      question,
      options: options.map((label) => ({ label, votes: 0 })),
      createdBy: req.user.name,
    });

    broadcastToMatch(req.params.id, { type: 'poll_update', matchId: req.params.id });
    res.status(201).json({ poll });
  } catch {
    res.status(500).json({ error: 'Failed to create poll' });
  }
});

// POST /api/matches/:id/polls/:pollId/vote (fan only) { optionIndex }
router.post('/:id/polls/:pollId/vote', requireAuth, async (req, res) => {
  try {
    if (req.user.role === 'admin') {
      return res.status(403).json({ error: 'Admins cannot vote in polls' });
    }
    const poll = await Poll.findOne({ _id: req.params.pollId, matchId: req.params.id });
    if (!poll || !poll.active) {
      return res.status(404).json({ error: 'Poll not found' });
    }

    const optionIndex = Number(req.body.optionIndex);
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= poll.options.length) {
      return res.status(400).json({ error: 'Invalid optionIndex' });
    }

    const already = poll.voters.some((v) => String(v.userId) === String(req.user.id));
    if (already) {
      return res.status(409).json({ error: 'You already voted in this poll' });
    }

    poll.options[optionIndex].votes += 1;
    poll.voters.push({ userId: req.user.id, optionIndex });
    await poll.save();

    broadcastToMatch(req.params.id, { type: 'poll_update', matchId: req.params.id });
    res.status(201).json({ poll });
  } catch {
    res.status(500).json({ error: 'Failed to submit vote' });
  }
});

// POST /api/matches/:id/simulate (admin only)
router.post('/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const ball = await simulateNextBall(req.params.id);
    if (!ball) {
      return res.status(409).json({ error: 'Simulation already in progress, try again' });
    }
    res.status(201).json({ ball });
  } catch (err) {
    if (err.message === 'Match not found') {
      return res.status(404).json({ error: 'Match not found' });
    }
    res.status(500).json({ error: 'Failed to simulate ball' });
  }
});

// POST /api/matches/:id/simulator (admin only) { action: 'start' | 'pause' | 'reset' }
router.post('/:id/simulator', requireAuth, requireAdmin, async (req, res) => {
  try {
    if (req.params.id !== 'demo') {
      return res.status(400).json({ error: 'Simulator controls are available for the demo match' });
    }
    const action = String(req.body.action || '').trim();
    if (action === 'pause') {
      stopDemoLoop();
    } else if (action === 'start') {
      const m = await Match.findOne({ matchId: 'demo' }).lean();
      if (m && m.status === 'completed') {
        await resetDemoMatch();
      }
      startDemoLoop();
    } else if (action === 'reset') {
      await resetDemoMatch();
      startDemoLoop();
    } else {
      return res.status(400).json({ error: "action must be 'start', 'pause', or 'reset'" });
    }
    const updated = await Match.findOne({ matchId: 'demo' }).lean();
    res.json({ running: isDemoLoopRunning(), match: serializeMatch(updated) });
  } catch {
    res.status(500).json({ error: 'Failed to update simulator state' });
  }
});

export default router;
