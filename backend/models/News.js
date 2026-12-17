import mongoose from "mongoose";

const newsSchema = new mongoose.Schema(
  {
    newsId: { type: String, unique: true, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    description: { type: String, default: "", trim: true, maxlength: 2000 },
    content: { type: String, default: "", trim: true, maxlength: 12000 },
    author: { type: String, default: "Staff Reporter", trim: true, maxlength: 120 },
    category: { type: String, default: "General", index: true },
    source: { type: String, default: "Unknown", trim: true, maxlength: 120, index: true },
    publisherId: { type: String, default: "" },
    url: { type: String, default: "#", trim: true, maxlength: 1000 },
    keywords: { type: [String], default: [] },
    entities: {
      type: [
        {
          name: { type: String, required: true, trim: true, maxlength: 120 },
          type: {
            type: String,
            enum: ["PERSON", "ORG", "LOCATION", "EVENT"],
            required: true
          },
          normalized: { type: String, default: "", trim: true, lowercase: true, maxlength: 120 },
          count: { type: Number, default: 1, min: 1 }
        }
      ],
      default: []
    },
    topics: { type: [String], default: [], index: true },
    geo: {
      country: { type: String, default: "", trim: true, maxlength: 80, index: true },
      state: { type: String, default: "", trim: true, maxlength: 80, index: true },
      city: { type: String, default: "", trim: true, maxlength: 80, index: true },
      lat: { type: Number, default: null },
      lng: { type: Number, default: null }
    },
    readingTimeMinutes: { type: Number, default: 1, min: 1 },
    sentiment: {
      type: String,
      enum: ["Positive", "Negative", "Neutral", "Analytical"],
      default: "Neutral"
    },
    emotion: {
      type: String,
      enum: ["Optimism", "Concern", "Urgency", "Curiosity", "Trust", "Neutral"],
      default: "Neutral"
    },
    summaries: {
      short: { type: String, default: "" },
      medium: { type: String, default: "" },
      detailed: { type: String, default: "" },
      eli12: { type: String, default: "" },
      bullets: { type: [String], default: [] }
    },
    credibility: {
      score: { type: Number, default: 80, min: 0, max: 100 },
      label: {
        type: String,
        enum: ["Verified", "Corroborated", "Needs Review", "Low Credibility"],
        default: "Corroborated"
      },
      flags: { type: [String], default: [] }
    },
    bias: {
      score: { type: Number, default: 15, min: 0, max: 100 },
      label: {
        type: String,
        enum: ["Factual / Neutral", "Slight Framing", "Opinion / Editorial"],
        default: "Factual / Neutral"
      },
      indicators: { type: [String], default: [] }
    },
    clusterId: { type: String, default: "", index: true },
    embedding: { type: [Number], default: [] },
    embeddingModel: { type: String, default: "", index: true },
    isBreaking: { type: Boolean, default: false, index: true },
    moderationStatus: {
      type: String,
      enum: ["approved", "flagged", "removed"],
      default: "approved"
    },
    publishedAt: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

newsSchema.index({ "entities.normalized": 1 });
newsSchema.index({ "geo.state": 1, "geo.city": 1 });

export default mongoose.model("News", newsSchema);
