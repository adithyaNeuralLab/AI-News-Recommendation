import mongoose from "mongoose";

export const API_KEY_SCOPES = ["read", "write"];
export const API_KEY_PLANS = ["free", "pro"];

const apiKeySchema = new mongoose.Schema(
  {
    keyId: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    prefix: { type: String, required: true, trim: true, maxlength: 24 },
    keyHash: { type: String, unique: true, required: true, index: true },
    plan: { type: String, enum: API_KEY_PLANS, default: "free", index: true },
    scopes: {
      type: [String],
      enum: API_KEY_SCOPES,
      default: ["read"]
    },
    rateLimitPerMinute: { type: Number, default: 60, min: 5, max: 1000 },
    dailyQuota: { type: Number, default: 1000, min: 50, max: 1000000 },
    usage: {
      totalRequests: { type: Number, default: 0, min: 0 },
      todayDate: { type: String, default: "" },
      todayRequests: { type: Number, default: 0, min: 0 },
      lastEndpoint: { type: String, default: "", maxlength: 160 }
    },
    lastUsedAt: { type: Date, default: null },
    revoked: { type: Boolean, default: false, index: true },
    revokedAt: { type: Date, default: null }
  },
  { collection: "ApiKeys", timestamps: true, versionKey: false }
);

apiKeySchema.index({ userId: 1, revoked: 1 });

export default mongoose.model("ApiKey", apiKeySchema);
