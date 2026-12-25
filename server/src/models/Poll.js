import mongoose from 'mongoose';

const pollSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, index: true },
    question: { type: String, required: true, trim: true, maxlength: 160 },
    options: [
      {
        label: { type: String, required: true, trim: true, maxlength: 60 },
        votes: { type: Number, default: 0 },
      },
    ],
    voters: [
      {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        optionIndex: { type: Number, required: true },
      },
    ],
    createdBy: { type: String, default: 'Admin' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export default mongoose.model('Poll', pollSchema);
