import mongoose from "mongoose";

const webhookDeliverySchema = new mongoose.Schema(
  {
    deliveryId: { type: String, unique: true, required: true, index: true },
    webhookId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    event: { type: String, required: true, maxlength: 60 },
    url: { type: String, required: true, maxlength: 500 },
    status: {
      type: String,
      enum: ["delivered", "failed", "retrying"],
      default: "retrying",
      index: true
    },
    statusCode: { type: Number, default: 0 },
    attempts: { type: Number, default: 0, min: 0 },
    durationMs: { type: Number, default: 0, min: 0 },
    error: { type: String, default: "", maxlength: 400 },
    payloadPreview: { type: String, default: "", maxlength: 400 }
  },
  { collection: "WebhookDeliveries", timestamps: true }
);

webhookDeliverySchema.index({ webhookId: 1, createdAt: -1 });
webhookDeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86400 });

export default mongoose.model("WebhookDelivery", webhookDeliverySchema);
