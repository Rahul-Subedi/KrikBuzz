import mongoose from 'mongoose';

const ballSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, index: true },
    seq: { type: Number, required: true },
    cycle: { type: Number, default: 1 },
    innings: { type: Number, required: true },
    over: { type: Number, required: true }, // 1-indexed over number (e.g. 1 = 0.1..0.6)
    ballInOver: { type: Number, required: true }, // 1..6 legal ball count in over (or current legal count for extras)
    isLegal: { type: Boolean, default: true },
    extraType: { type: String, enum: ['none', 'wide', 'noball'], default: 'none' },
    runsBat: { type: Number, default: 0 },
    runsExtra: { type: Number, default: 0 },
    totalRuns: { type: Number, default: 0 },
    isWicket: { type: Boolean, default: false },
    wicketType: { type: String, default: '' },
    batter: { type: String, required: true },
    bowler: { type: String, required: true },
    label: { type: String, required: true }, // e.g. "0", "1", "4", "6", "W", "WD", "NB"
    commentary: { type: String, default: '' },
    scoreSnapshot: {
      runs: Number,
      wickets: Number,
      legalBalls: Number,
      overs: String,
      runRate: Number,
    },
  },
  { timestamps: true }
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

export default mongoose.model('Ball', ballSchema);
