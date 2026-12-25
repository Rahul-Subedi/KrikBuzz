import mongoose from 'mongoose';

const matchSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true },
    teamA: { type: String, required: true },
    teamB: { type: String, required: true },
    battingTeam: { type: String, required: true },
    bowlingTeam: { type: String, required: true },
    oversLimit: { type: Number, default: 20 },
    status: { type: String, enum: ['live', 'completed'], default: 'live' },
    innings: { type: Number, default: 1 },
    runs: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    legalBalls: { type: Number, default: 0 },
    striker: { type: String, default: '' },
    nonStriker: { type: String, default: '' },
    nextBatterIndex: { type: Number, default: 2 },
    target: { type: Number, default: null },
    lastSeq: { type: Number, default: 0 },
    cycle: { type: Number, default: 1 },
    result: { type: String, default: '' },
    summary: { type: [String], default: [] },
  },
  { timestamps: true }
);

export default mongoose.model('Match', matchSchema);
