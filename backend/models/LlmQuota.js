import mongoose from "mongoose";

const llmQuotaSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, trim: true, maxlength: 64 },
    date: { type: String, required: true, trim: true, maxlength: 10 }, // YYYY-MM-DD (UTC)
    count: { type: Number, default: 0, min: 0 },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    }
  },
  { timestamps: true }
);

llmQuotaSchema.index({ userId: 1, date: 1 }, { unique: true });
llmQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("LlmQuota", llmQuotaSchema);
