import mongoose from "mongoose";

const interactionSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },
    newsId: { type: String, required: true, index: true },
    action: {
      type: String,
      enum: ["read", "like", "bookmark", "share"],
      required: true
    },
    durationSeconds: { type: Number, default: 0, min: 0, max: 7200 },
    experimentGroup: { type: String, enum: ["A", "B"], default: "B" },
    timestamp: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

export default mongoose.model("Interaction", interactionSchema);
