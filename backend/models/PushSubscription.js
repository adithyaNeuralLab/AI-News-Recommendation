import mongoose from "mongoose";

const pushSubscriptionSchema = new mongoose.Schema(
  {
    subscriptionId: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, trim: true, index: true },
    deviceId: { type: String, default: "", trim: true, maxlength: 120 },
    deviceLabel: { type: String, default: "Web Browser", trim: true, maxlength: 120 },
    endpoint: { type: String, unique: true, required: true, trim: true, maxlength: 2000 },
    keys: {
      p256dh: { type: String, required: true, trim: true, maxlength: 512 },
      auth: { type: String, required: true, trim: true, maxlength: 256 }
    },
    userAgent: { type: String, default: "", maxlength: 300 },
    active: { type: Boolean, default: true, index: true },
    failureCount: { type: Number, default: 0, min: 0 },
    lastSuccessAt: { type: Date, default: null }
  },
  { collection: "PushSubscriptions", timestamps: true, versionKey: false }
);

pushSubscriptionSchema.index({ userId: 1, active: 1 });
pushSubscriptionSchema.index({ userId: 1, deviceId: 1 });

export default mongoose.model("PushSubscription", pushSubscriptionSchema);
