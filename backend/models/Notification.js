import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema(
  {
    notificationId: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, index: true },
    type: {
      type: String,
      enum: ["breaking", "digest", "replies", "followed", "badge", "system"],
      default: "system"
    },
    category: {
      type: String,
      enum: ["breaking", "digest", "replies", "followed", "system"],
      default: "system"
    },
    title: { type: String, required: true, maxlength: 200 },
    message: { type: String, required: true, maxlength: 500 },
    newsId: { type: String, default: "" },
    url: { type: String, default: "", maxlength: 1000 },
    storyKey: { type: String, default: "", index: true },
    channels: { type: [String], default: ["inApp"] },
    readBy: { type: [String], default: [] }
  },
  { timestamps: true }
);

notificationSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model("Notification", notificationSchema);
