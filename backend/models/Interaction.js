import mongoose from "mongoose";

const interactionSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },
    newsId: { type: String, required: true, index: true },
    action: {
      type: String,
      enum: ["view", "summary", "read", "like", "bookmark", "share", "dwell", "scroll", "tts_listen", "swipe_like", "swipe_skip"],
      required: true
    },
    source: {
      type: String,
      enum: ["explicit", "implicit", "onboarding"],
      default: "explicit"
    },
    durationSeconds: { type: Number, default: 0, min: 0, max: 7200 },
    scrollDepth: { type: Number, default: 0, min: 0, max: 100 },
    ttsSeconds: { type: Number, default: 0, min: 0, max: 7200 },
    experimentGroup: { type: String, enum: ["A", "B", "C"], default: "C" },
    timestamp: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

interactionSchema.index({ userId: 1, timestamp: -1 });
interactionSchema.index({ newsId: 1, action: 1, timestamp: -1 });
interactionSchema.index({ timestamp: -1, userId: 1 });

export default mongoose.model("Interaction", interactionSchema);
