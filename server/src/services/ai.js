const GEMINI_API_KEY = () => process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = () => process.env.GEMINI_MODEL || 'gemini-2.0-flash';

async function callGemini(prompt, systemInstruction = '', temperature = 0.2) {
  const key = GEMINI_API_KEY();
  if (!key) return null;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL()}:generateContent?key=${key}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature, maxOutputTokens: 160 },
  };
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? text.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function pickLine(lines, seed) {
  const idx = Math.abs(Number(seed) || 0) % lines.length;
  return lines[idx];
}

export function fallbackCommentary(ball) {
  const ov = `${ball.over - 1}.${ball.ballInOver}`;
  const bat = ball.batter;
  const bowl = ball.bowler;
  const score = `${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}`;
  const seed = (ball.seq || 0) + (ball.over || 0) * 7 + (ball.ballInOver || 0);

  if (ball.isWicket) {
    const w = ball.wicketType || 'out';
    return `${ov} ${pickLine([
      `Timber and heartbreak! ${bowl} sends ${bat} packing (${w}) — the stadium just forgot how to breathe. ${score}.`,
      `And that's curtains! ${bowl} gets the big fish ${bat} (${w}), leaving the dugout very quiet. ${score}.`,
      `Oh, plot twist! ${bat} departs (${w}) off ${bowl} — bowlers everywhere just smiled a little. ${score}.`,
      `Done and dusted! ${bowl} strikes (${w}) and ${bat} takes the long walk back. ${score}.`,
    ], seed)}`;
  }
  if (ball.extraType === 'wide') {
    return `${ov} ${pickLine([
      `Way off the radar from ${bowl}! Free run on the board — the scoreboard says thank you.`,
      `Wide ball! ${bowl} briefly forgot where the pitch was. Extra run gifted, ${score}.`,
      `${bowl} bowls one for the fans in the next postcode — wide called, free run added.`,
    ], seed)}`;
  }
  if (ball.extraType === 'noball') {
    return `${ov} ${pickLine([
      `Uh-oh, ${bowl} oversteps! No ball plus ${ball.totalRuns} total run(s) — a gift-wrapped delivery.`,
      `No ball! ${bowl} gives ${bat} an extra lifeline and ${ball.totalRuns} run(s) to celebrate.`,
    ], seed)}`;
  }
  if (ball.runsBat === 6) {
    return `${ov} ${pickLine([
      `SIX! ${bat} sends ${bowl} into orbit — somebody call air traffic control! ${score}.`,
      `BOOM! Massive maximum by ${bat} off ${bowl}. That ball left with a forwarding address! ${score}.`,
      `Gone, gone, gone! ${bat} greets ${bowl} with pure disdain and six glorious runs. ${score}.`,
      `What a strike! ${bat} clears the ropes off ${bowl} like it owed him money. ${score}.`,
    ], seed)}`;
  }
  if (ball.runsBat === 4) {
    return `${ov} ${pickLine([
      `FOUR! Pure poetry from ${bat} off ${bowl} — velvet timing, ruthless result. ${score}.`,
      `Cracked for FOUR! ${bat} picks up a boundary off ${bowl} and barely breaks a sweat. ${score}.`,
      `Shot! ${bat} finds the rope off ${bowl} — blink and you missed it. ${score}.`,
      `FOUR! ${bowl} tries to challenge ${bat} and learns a four-run lesson. ${score}.`,
    ], seed)}`;
  }
  if (ball.runsBat === 0) {
    return `${ov} ${pickLine([
      `Dot ball! ${bowl} keeps ${bat} honest — silence is golden if you're the bowling side.`,
      `Nothing doing there. ${bowl} ties ${bat} down with a tidy dot.`,
      `No run! A polite stare-off between ${bat} and ${bowl} — round goes to the bowler.`,
      `Dot! ${bowl} sneaks another economical ball past ${bat}'s patience.`,
    ], seed)}`;
  }
  if (ball.runsBat === 2) {
    return `${ov} ${pickLine([
      `Quick brace! ${bat} pinches 2 runs off ${bowl} — busy batting, happy scoreboard.`,
      `Two more to ${bat}! Smart running off ${bowl} keeps the ticker humming.`,
      `Tidy 2 off ${bowl}! ${bat} turns quiet pressure into easy runs.`,
    ], seed)}`;
  }
  return `${ov} ${pickLine([
    `Easy single! ${bat} nudges ${bowl} for 1 and keeps the strike turning.`,
    `Tick-tock goes the scoreboard — ${bat} picks up ${ball.runsBat} off ${bowl}.`,
    `Calm and collected: ${bat} rotates the strike with ${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'} off ${bowl}.`,
  ], seed)}`;
}

export async function generateCommentary(ball) {
  const prompt = `Write exactly ONE witty, vivid, occasionally humorous cricket commentary sentence (Harsha Bhogle / IPL style) using ONLY this ball data.
Strict rules:
- Output one crisp sentence only (max ~22 words).
- Never invent fielders, shot zones, ball speeds, crowd counts, or unrecorded stats.
- Mention the batter/bowler naturally and match the mood of the outcome.

Ball data:
${JSON.stringify({
  over: `${ball.over - 1}.${ball.ballInOver}`,
  batter: ball.batter,
  bowler: ball.bowler,
  label: ball.label,
  runsBat: ball.runsBat,
  totalRuns: ball.totalRuns,
  extraType: ball.extraType,
  isWicket: ball.isWicket,
  wicketType: ball.wicketType,
  score: `${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}`,
})}`;
  const llm = await callGemini(
    prompt,
    'You are a witty, poetic, charismatic cricket commentator. Stay strictly grounded in the JSON facts — never hallucinate details.',
    0.75
  );
  return llm || fallbackCommentary(ball);
}

const BANNED_PATTERNS = [
  /\b(fuck|shit|bitch|asshole|bastard|dick|slut|whore|cunt|retard|idiot|moron|stupid|scum)\b/i,
  /\b(kill yourself|kys|go die|i will kill)\b/i,
  /\b(mc|bc|bhenchod|madarchod|chutiya|gaandu|harami)\b/i,
];

export async function moderateMessage(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) {
    return { allowed: false, reason: 'Message cannot be empty' };
  }
  for (const re of BANNED_PATTERNS) {
    if (re.test(cleaned)) {
      return { allowed: false, reason: 'Message blocked by moderation policy' };
    }
  }
  if (GEMINI_API_KEY()) {
    const verdict = await callGemini(
      `Classify whether this cricket fan chat message contains abuse, hate speech, harassment, or severe profanity. Reply ONLY with ALLOW or BLOCK.\nMessage: "${cleaned.replace(/"/g, "'")}"`,
      'You are a strict content moderator. Output only ALLOW or BLOCK.'
    );
    if (verdict && verdict.toUpperCase().includes('BLOCK')) {
      return { allowed: false, reason: 'Message blocked by AI moderation' };
    }
  }
  return { allowed: true };
}

function deterministicAnswer(question, stats) {
  const q = question.toLowerCase();

  // Refuse questions that cannot be answered from stored ball-by-ball data
  const outOfScope =
    /\b(weather|rain|temperature|pitch|stadium|venue|crowd|umpire|coach|captain|toss|injury|injured|next ball|who will win|predict|future|history|world cup|ipl|last year|salary|age|wife|girlfriend)\b/.test(
      q
    );
  if (outOfScope) {
    return "I can only answer questions from this match's recorded ball-by-ball data, and that information isn't available here.";
  }

  if (stats.totalBallsRecorded === 0) {
    return 'No balls have been recorded yet in this match, so there are no stats to report.';
  }

  if (/\b(top scorer|highest scorer|most runs|leading scorer|best batter|best batsman|top batter)\b/.test(q)) {
    const t = stats.topScorer;
    return t
      ? `${t.name} is the top scorer with ${t.runs} run${t.runs === 1 ? '' : 's'} off ${t.balls} ball${t.balls === 1 ? '' : 's'} (${t.fours} fours, ${t.sixes} sixes).`
      : 'No batting data is available yet.';
  }

  if (/\b(top bowler|most wickets|leading wicket|best bowler|wickets taken)\b/.test(q)) {
    const b = stats.topBowler;
    return b
      ? `${b.name} leads the bowling with ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} for ${b.runs} runs in ${b.overs} overs (econ ${b.economy}).`
      : 'No bowling data is available yet.';
  }

  if (/\b(run rate|crr|economy rate)\b/.test(q)) {
    return `Current run rate is ${stats.runRate} (${stats.runs}/${stats.wickets} in ${stats.overs} overs).`;
  }

  if (/\b(six|sixes|6s)\b/.test(q)) {
    return `There have been ${stats.sixes} six${stats.sixes === 1 ? '' : 'es'} hit in the current innings data.`;
  }

  if (/\b(four|fours|4s|boundar)\b/.test(q)) {
    return `There have been ${stats.fours} four${stats.fours === 1 ? '' : 's'} and ${stats.sixes} six${stats.sixes === 1 ? '' : 'es'} (${stats.fours + stats.sixes} total boundaries).`;
  }

  if (/\b(extra|extras|wide|wides|no ball|noball)\b/.test(q)) {
    return `Extras total ${stats.extras} (${stats.wides} wide${stats.wides === 1 ? '' : 's'}, ${stats.noballs} no-ball${stats.noballs === 1 ? '' : 's'}).`;
  }

  if (/\b(score|wickets|overs|status|batting)\b/.test(q)) {
    const targetText = stats.target ? ` chasing ${stats.target}` : '';
    return `${stats.battingTeam} are ${stats.runs}/${stats.wickets} in ${stats.overs} overs (CRR ${stats.runRate})${targetText}.`;
  }

  if (/\b(last ball|recent|latest)\b/.test(q) && stats.lastBall) {
    return `Last ball: ${stats.lastBall.commentary || `${stats.lastBall.label} by ${stats.lastBall.batter} off ${stats.lastBall.bowler}`}`;
  }

  return `I don't have enough data to answer that specifically. Current match state: ${stats.battingTeam} ${stats.runs}/${stats.wickets} (${stats.overs} ov, CRR ${stats.runRate}).`;
}

export async function answerMatchQuestion(question, stats) {
  const q = String(question || '').trim();
  if (!q) return 'Please ask a question about the current match.';

  if (GEMINI_API_KEY()) {
    const compactContext = {
      title: stats.title,
      innings: stats.innings,
      battingTeam: stats.battingTeam,
      bowlingTeam: stats.bowlingTeam,
      score: `${stats.runs}/${stats.wickets}`,
      overs: stats.overs,
      runRate: stats.runRate,
      target: stats.target,
      fours: stats.fours,
      sixes: stats.sixes,
      extras: stats.extras,
      wides: stats.wides,
      noballs: stats.noballs,
      topScorer: stats.topScorer,
      topBowler: stats.topBowler,
      batters: stats.batters.slice(0, 8),
      bowlers: stats.bowlers.slice(0, 8),
      recentBalls: stats.recentBalls,
    };

    const prompt = `Answer the fan's question using ONLY the JSON match data below.
Rules:
- Never invent, guess, or extrapolate any number or fact not present in the JSON.
- If the JSON cannot answer the question (e.g. weather, pitch, injuries, future outcomes, history), politely refuse and say the data isn't available.
- Keep it to 1-2 short sentences.

Match JSON:
${JSON.stringify(compactContext)}

Question: ${q}`;

    const llm = await callGemini(
      prompt,
      'You are a strictly grounded cricket stats assistant. Never hallucinate numbers.'
    );
    if (llm) return llm;
  }

  return deterministicAnswer(q, stats);
}

export async function generateInningsSummary(stats, innings) {
  const fallback = [
    `${stats.battingTeam} finished innings ${innings} on ${stats.runs}/${stats.wickets} in ${stats.overs} overs (RR ${stats.runRate}).`,
    stats.topScorer
      ? `Top batter: ${stats.topScorer.name} with ${stats.topScorer.runs} (${stats.topScorer.balls}b, ${stats.topScorer.fours}x4, ${stats.topScorer.sixes}x6).`
      : 'No standout batting figure recorded.',
    stats.topBowler
      ? `Top bowler: ${stats.topBowler.name} with ${stats.topBowler.wickets}/${stats.topBowler.runs} in ${stats.topBowler.overs} overs.`
      : 'No wickets recorded in the innings.',
  ];

  if (!GEMINI_API_KEY()) return fallback;

  const prompt = `Give exactly 3 short bullet highlights (one line each, no numbering) summarizing innings ${innings} strictly from this JSON:
${JSON.stringify({
  battingTeam: stats.battingTeam,
  score: `${stats.runs}/${stats.wickets}`,
  overs: stats.overs,
  runRate: stats.runRate,
  fours: stats.fours,
  sixes: stats.sixes,
  topScorer: stats.topScorer,
  topBowler: stats.topBowler,
})}`;
  const llm = await callGemini(prompt, 'Output exactly 3 grounded one-line highlights.');
  if (!llm) return fallback;
  const lines = llm
    .split('\n')
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 3);
  return lines.length === 3 ? lines : fallback;
}
