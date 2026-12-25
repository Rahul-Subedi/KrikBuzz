export const BUCKETS = ['0-5', '6-10', '11+'];

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${completed}.${balls}`;
}

export function calcRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function runsToBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = runsToBucket(actualRuns);
  const pIdx = BUCKETS.indexOf(predictedBucket);
  const aIdx = BUCKETS.indexOf(actualBucket);
  if (pIdx === -1 || aIdx === -1) return { actualBucket, points: 0 };
  if (pIdx === aIdx) return { actualBucket, points: 10 };
  if (Math.abs(pIdx - aIdx) === 1) return { actualBucket, points: 3 };
  return { actualBucket, points: 0 };
}

export function computeMatchStats(match, balls) {
  const batting = new Map();
  const bowling = new Map();
  let fours = 0;
  let sixes = 0;
  let wides = 0;
  let noballs = 0;

  for (const b of balls) {
    if (!batting.has(b.batter)) {
      batting.set(b.batter, { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false });
    }
    const bat = batting.get(b.batter);
    bat.runs += b.runsBat || 0;
    // Wides do NOT count as a ball faced; legal balls and no-balls DO count
    if (b.isLegal || b.extraType === 'noball') bat.balls += 1;
    if (b.runsBat === 4) {
      bat.fours += 1;
      fours += 1;
    }
    if (b.runsBat === 6) {
      bat.sixes += 1;
      sixes += 1;
    }
    if (b.isWicket) bat.out = true;

    if (!bowling.has(b.bowler)) {
      bowling.set(b.bowler, { name: b.bowler, runs: 0, legalBalls: 0, wickets: 0 });
    }
    const bowl = bowling.get(b.bowler);
    bowl.runs += b.totalRuns || 0;
    if (b.isLegal) bowl.legalBalls += 1;
    if (b.isWicket) bowl.wickets += 1;

    if (b.extraType === 'wide') wides += 1;
    if (b.extraType === 'noball') noballs += 1;
  }

  const batters = [...batting.values()]
    .map((b) => ({
      ...b,
      strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlers = [...bowling.values()]
    .map((bw) => ({
      ...bw,
      overs: formatOvers(bw.legalBalls),
      economy: calcRunRate(bw.runs, bw.legalBalls),
    }))
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

  const lastBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const recentBalls = balls.slice(-6).map((b) => b.label);

  return {
    matchId: match.matchId,
    title: match.title,
    status: match.status,
    innings: match.innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    runs: match.runs,
    wickets: match.wickets,
    legalBalls: match.legalBalls,
    overs: formatOvers(match.legalBalls),
    runRate: calcRunRate(match.runs, match.legalBalls),
    target: match.target,
    totalBallsRecorded: balls.length,
    fours,
    sixes,
    extras: wides + noballs,
    wides,
    noballs,
    topScorer: batters[0] || null,
    topBowler: bowlers[0] || null,
    batters,
    bowlers,
    lastBall,
    recentBalls,
  };
}
