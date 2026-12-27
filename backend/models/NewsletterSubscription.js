import mongoose from "mongoose";

const newsletterSubscriptionSchema = new mongoose.Schema(
  {
    subscriptionId: { type: String, unique: true, required: true, index: true },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160, index: true },
    userId: { type: String, default: "", trim: true, index: true },
    topics: { type: [String], default: ["Technology", "AI"] },
    status: {
      type: String,
      enum: ["pending", "confirmed", "unsubscribed"],
      default: "pending",
      index: true
    },
    confirmToken: { type: String, default: "", index: true },
    unsubscribeToken: { type: String, required: true, index: true },
    // Privacy-respecting: open/click tracking is strictly opt-in (defaults to false)
    trackingOptIn: { type: Boolean, default: false },
    confirmedAt: { type: Date, default: null },
    unsubscribedAt: { type: Date, default: null },
    opensCount: { type: Number, default: 0, min: 0 },
    clicksCount: { type: Number, default: 0, min: 0 }
  },
  { collection: "NewsletterSubscriptions", timestamps: true }
);

newsletterSubscriptionSchema.index({ email: 1, status: 1 });

export default mongoose.model("NewsletterSubscription", newsletterSubscriptionSchema);
