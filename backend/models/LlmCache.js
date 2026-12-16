import mongoose from "mongoose";

export const DEFAULT_CACHE_TTL_DAYS = 7;

const llmCacheSchema = new mongoose.Schema(
  {
    cacheKey: { type: String, required: true, unique: true, index: true },
    provider: { type: String, required: true, trim: true, maxlength: 40 },
    model: { type: String, required: true, trim: true, maxlength: 120 },
    taskType: { type: String, default: "general", trim: true, maxlength: 60 },
    responseText: { type: String, required: true },
    hitCount: { type: Number, default: 0, min: 0 },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + DEFAULT_CACHE_TTL_DAYS * 24 * 60 * 60 * 1000)
    }
  },
  { timestamps: true }
);

// MongoDB TTL index automatically purges expired cache entries (7-day default TTL)
llmCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("LlmCache", llmCacheSchema);
