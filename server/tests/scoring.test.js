import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatOvers,
  calcRunRate,
  runsToBucket,
  scorePrediction,
  computeMatchStats,
} from '../src/services/scoring.js';
import { moderateMessage, answerMatchQuestion } from '../src/services/ai.js';

test('formatOvers counts legal balls only', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(14), '2.2');
});

test('calcRunRate handles zero balls and computes accurately', () => {
  assert.equal(calcRunRate(0, 0), 0);
  assert.equal(calcRunRate(12, 6), 12);
  assert.equal(calcRunRate(15, 12), 7.5);
});

test('runsToBucket and scorePrediction enforce 10/3/0 scoring', () => {
  assert.equal(runsToBucket(0), '0-5');
  assert.equal(runsToBucket(5), '0-5');
  assert.equal(runsToBucket(6), '6-10');
  assert.equal(runsToBucket(10), '6-10');
  assert.equal(runsToBucket(11), '11+');

  assert.deepEqual(scorePrediction('0-5', 4), { actualBucket: '0-5', points: 10 });
  assert.deepEqual(scorePrediction('0-5', 8), { actualBucket: '6-10', points: 3 });
  assert.deepEqual(scorePrediction('0-5', 14), { actualBucket: '11+', points: 0 });
  assert.deepEqual(scorePrediction('11+', 9), { actualBucket: '6-10', points: 3 });
});

test('computeMatchStats and AI Q&A stay strictly grounded', async () => {
  const match = {
    matchId: 'demo',
    title: 'IND vs AUS',
    status: 'live',
    innings: 1,
    battingTeam: 'IND',
    bowlingTeam: 'AUS',
    runs: 11,
    wickets: 1,
    legalBalls: 3,
    target: null,
  };
  const balls = [
    { seq: 1, batter: 'R. Sharma', bowler: 'M. Starc', isLegal: true, extraType: 'none', runsBat: 4, runsExtra: 0, totalRuns: 4, isWicket: false, label: '4' },
    { seq: 2, batter: 'R. Sharma', bowler: 'M. Starc', isLegal: true, extraType: 'none', runsBat: 6, runsExtra: 0, totalRuns: 6, isWicket: false, label: '6' },
    { seq: 3, batter: 'R. Sharma', bowler: 'M. Starc', isLegal: false, extraType: 'wide', runsBat: 0, runsExtra: 1, totalRuns: 1, isWicket: false, label: 'WD' },
    { seq: 4, batter: 'R. Sharma', bowler: 'M. Starc', isLegal: true, extraType: 'none', runsBat: 0, runsExtra: 0, totalRuns: 0, isWicket: true, label: 'W' },
  ];

  const stats = computeMatchStats(match, balls);
  assert.equal(stats.topScorer.name, 'R. Sharma');
  assert.equal(stats.topScorer.runs, 10);
  assert.equal(stats.fours, 1);
  assert.equal(stats.sixes, 1);
  assert.equal(stats.extras, 1);

  const topAns = await answerMatchQuestion('Who is the top scorer?', stats);
  assert.match(topAns, /R\. Sharma/);
  assert.match(topAns, /10/);

  const refuseAns = await answerMatchQuestion('What is the weather at the stadium?', stats);
  assert.match(refuseAns, /not available|isn't available/i);
});

test('moderateMessage blocks abusive messages', async () => {
  const ok = await moderateMessage('What a great shot!');
  assert.equal(ok.allowed, true);

  const blocked = await moderateMessage('you are a fucking idiot');
  assert.equal(blocked.allowed, false);
});
