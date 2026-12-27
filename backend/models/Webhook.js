import mongoose from "mongoose";

export const WEBHOOK_EVENTS = ["article.breaking", "cluster.updated", "digest.ready"];

const webhookSchema = new mongoose.Schema(
  {
    webhookId: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    url: { type: String, required: true, trim: true, maxlength: 500 },
    events: {
      type: [String],
      enum: WEBHOOK_EVENTS,
      default: ["article.breaking"]
    },
    secret: { type: String, required: true, maxlength: 120 },
    active: { type: Boolean, default: true, index: true },
    lastDeliveredAt: { type: Date, default: null },
    consecutiveFailures: { type: Number, default: 0, min: 0 }
  },
  { collection: "Webhooks", timestamps: true }
);

webhookSchema.index({ active: 1, events: 1 });

export default mongoose.model("Webhook", webhookSchema);
