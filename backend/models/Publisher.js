import mongoose from "mongoose";

const publisherSchema = new mongoose.Schema(
  {
    publisherId: { type: String, unique: true, required: true, index: true },
    name: { type: String, required: true, unique: true, trim: true, maxlength: 120 },
    domain: { type: String, default: "", trim: true, maxlength: 160 },
    rssUrl: { type: String, default: "", trim: true, maxlength: 500 },
    category: { type: String, default: "General" },
    language: {
      type: String,
      enum: ["en", "kn", "hi", "ta", "te", "mr", "bn"],
      default: "en",
      index: true
    },
    credibilityScore: { type: Number, default: 85, min: 0, max: 100 },
    reputation: { type: Number, default: 85, min: 0, max: 100, index: true },
    reputationMetrics: {
      historicalCorrectionRate: { type: Number, default: 0, min: 0, max: 1 },
      clickbaitRatio: { type: Number, default: 0, min: 0, max: 1 },
      corroborationRate: { type: Number, default: 0.5, min: 0, max: 1 },
      articlesEvaluated: { type: Number, default: 0, min: 0 },
      lastComputedAt: { type: Date, default: null }
    },
    transparencyScore: { type: Number, default: 85, min: 0, max: 100 },
    accuracyScore: { type: Number, default: 86, min: 0, max: 100 },
    editorialNotes: { type: String, default: "Independent editorial standards." },
    followers: { type: [String], default: [] },
    isVerified: { type: Boolean, default: true },
    active: { type: Boolean, default: true }
  },
  { timestamps: true }
);

export default mongoose.model("Publisher", publisherSchema);
