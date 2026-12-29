import mongoose from "mongoose";

const newsSchema = new mongoose.Schema(
  {
    newsId: { type: String, unique: true, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    description: { type: String, default: "", trim: true, maxlength: 2000 },
    content: { type: String, default: "", trim: true, maxlength: 12000 },
    author: { type: String, default: "Staff Reporter", trim: true, maxlength: 120 },
    category: { type: String, default: "General", index: true },
    language: {
      type: String,
      enum: ["en", "kn", "hi", "ta", "te", "mr", "bn"],
      default: "en",
      index: true
    },
    source: { type: String, default: "Unknown", trim: true, maxlength: 120, index: true },
    publisherId: { type: String, default: "" },
    url: { type: String, default: "#", trim: true, maxlength: 1000 },
    imageUrl: { type: String, default: "", trim: true, maxlength: 1000 },
    media: {
      type: {
        type: String,
        enum: ["article", "video"],
        default: "article",
        index: true
      },
      videoProvider: { type: String, enum: ["", "youtube"], default: "" },
      videoId: { type: String, default: "", maxlength: 32 },
      embedUrl: { type: String, default: "", maxlength: 300 },
      channelId: { type: String, default: "", maxlength: 64 },
      durationSeconds: { type: Number, default: 0, min: 0 },
      transcript: { type: String, default: "", maxlength: 30000 },
      transcriptSummary: { type: String, default: "", maxlength: 2000 }
    },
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
    fullText: {
      text: { type: String, default: "", maxlength: 60000 },
      paragraphs: { type: [String], default: [] },
      leadImage: { type: String, default: "", maxlength: 1000 },
      byline: { type: String, default: "", maxlength: 200 },
      excerpt: { type: String, default: "", maxlength: 1000 },
      wordCount: { type: Number, default: 0, min: 0 },
      readingTimeMinutes: { type: Number, default: 1, min: 1 },
      extractedAt: { type: Date, default: null },
      extractor: { type: String, default: "" }
    },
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
      computedScore: { type: Number, default: null, min: 0, max: 100 },
      label: {
        type: String,
        enum: ["Verified", "Corroborated", "Needs Review", "Low Credibility"],
        default: "Corroborated"
      },
      flags: { type: [String], default: [] },
      corroborationScore: { type: Number, default: 35, min: 0, max: 100 },
      corroboratingPublishers: { type: [String], default: [] },
      claims: {
        type: [
          {
            claimId: { type: String, default: "" },
            text: { type: String, default: "" },
            signals: { type: [String], default: [] },
            checkabilityScore: { type: Number, default: 0 },
            corroboratingCount: { type: Number, default: 0 },
            supportingPublishers: { type: [String], default: [] }
          }
        ],
        default: []
      },
      factChecks: {
        type: [
          {
            claimText: { type: String, default: "" },
            matchedClaim: { type: String, default: "" },
            verdict: { type: String, default: "Unverified" },
            publisher: { type: String, default: "" },
            url: { type: String, default: "#" },
            source: { type: String, default: "local-factchecks" },
            matchScore: { type: Number, default: 0 }
          }
        ],
        default: []
      },
      breakdown: {
        type: mongoose.Schema.Types.Mixed,
        default: null
      },
      urlChecks: {
        shortenedUrl: { type: Boolean, default: false },
        mismatchedDomain: { type: Boolean, default: false },
        missingPublishDate: { type: Boolean, default: false },
        suspiciousImageUrl: { type: Boolean, default: false },
        urlDomain: { type: String, default: "" },
        expectedDomain: { type: String, default: "" },
        flags: { type: [String], default: [] }
      },
      editorOverride: {
        active: { type: Boolean, default: false },
        verdict: {
          type: String,
          enum: ["", "Verified", "Corroborated", "Needs Review", "Low Credibility"],
          default: ""
        },
        score: { type: Number, default: null, min: 0, max: 100 },
        note: { type: String, default: "", maxlength: 1000 },
        overriddenBy: { type: String, default: "" },
        overriddenByName: { type: String, default: "" },
        overriddenByRole: { type: String, default: "" },
        overriddenAt: { type: Date, default: null },
        history: {
          type: [
            {
              action: { type: String, default: "pin" },
              verdict: { type: String, default: "" },
              score: { type: Number, default: null },
              note: { type: String, default: "" },
              actorUserId: { type: String, default: "" },
              actorName: { type: String, default: "" },
              actorRole: { type: String, default: "" },
              at: { type: Date, default: Date.now }
            }
          ],
          default: []
        }
      }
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
    takedown: {
      status: {
        type: String,
        enum: ["active", "unpublished", "flagged"],
        default: "active",
        index: true
      },
      reason: { type: String, default: "", maxlength: 500 },
      actorUserId: { type: String, default: "", maxlength: 64 },
      actorName: { type: String, default: "", maxlength: 120 },
      takenDownAt: { type: Date, default: null },
      restoredAt: { type: Date, default: null }
    },
    publishedAt: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

newsSchema.index({ "entities.normalized": 1 });
newsSchema.index({ "geo.state": 1, "geo.city": 1 });
// Compound, partial & text indexes for horizontal scaling & cursor pagination
newsSchema.index({ "takedown.status": 1, moderationStatus: 1, publishedAt: -1, _id: -1 });
newsSchema.index({ category: 1, publishedAt: -1, _id: -1 });
newsSchema.index({ language: 1, publishedAt: -1, _id: -1 });
newsSchema.index({ source: 1, publishedAt: -1 });
newsSchema.index(
  { isBreaking: 1, publishedAt: -1 },
  { partialFilterExpression: { isBreaking: true }, name: "news_breaking_partial" }
);
newsSchema.index(
  { title: "text", description: "text", keywords: "text" },
  { weights: { title: 5, keywords: 3, description: 1 }, name: "news_text_search" }
);

export default mongoose.model("News", newsSchema);
