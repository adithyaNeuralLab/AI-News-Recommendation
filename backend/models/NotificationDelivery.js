import mongoose from "mongoose";

const notificationDeliverySchema = new mongoose.Schema(
  {
    deliveryId: { type: String, unique: true, required: true, index: true },
    dedupeKey: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, trim: true, index: true },
    notificationId: { type: String, default: "" },
    storyKey: { type: String, default: "", trim: true, index: true },
    channel: {
      type: String,
      required: true,
      enum: ["inApp", "push", "email", "telegram"],
      index: true
    },
    category: {
      type: String,
      required: true,
      enum: ["breaking", "digest", "replies", "followed", "system"],
      index: true
    },
    status: {
      type: String,
      enum: [
        "queued",
        "sent",
        "retrying",
        "dead_letter",
        "skipped_quiet_hours",
        "skipped_cap",
        "skipped_disabled"
      ],
      default: "queued",
      index: true
    },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 3, min: 1, max: 10 },
    nextAttemptAt: { type: Date, default: null, index: true },
    lastError: { type: String, default: "", maxlength: 500 },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    sentAt: { type: Date, default: null }
  },
  { collection: "NotificationDeliveries", timestamps: true, versionKey: false }
);

notificationDeliverySchema.index({ userId: 1, status: 1, createdAt: -1 });
notificationDeliverySchema.index({ status: 1, nextAttemptAt: 1 });

export default mongoose.model("NotificationDelivery", notificationDeliverySchema);
