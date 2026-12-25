import mongoose from 'mongoose';

const predictionSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true },
    innings: { type: Number, required: true },
    over: { type: Number, required: true }, // 1-indexed over predicted
    bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
    actualRuns: { type: Number, default: null },
    actualBucket: { type: String, default: null },
    points: { type: Number, default: null }, // null = pending, 10 exact, 3 adjacent, 0 miss
    scored: { type: Boolean, default: false },
  },
  { timestamps: true }
);

predictionSchema.index({ matchId: 1, userId: 1, innings: 1, over: 1 }, { unique: true });

export default mongoose.model('Prediction', predictionSchema);
