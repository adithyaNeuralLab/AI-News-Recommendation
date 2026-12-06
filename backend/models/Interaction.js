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
    timestamp: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

export default mongoose.model("Interaction", interactionSchema);
