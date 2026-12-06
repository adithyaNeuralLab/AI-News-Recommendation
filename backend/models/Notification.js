import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema(
  {
    notificationId: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, index: true },
    type: {
      type: String,
      enum: ["breaking", "digest", "badge", "system"],
      default: "system"
    },
    title: { type: String, required: true, maxlength: 200 },
    message: { type: String, required: true, maxlength: 500 },
    newsId: { type: String, default: "" },
    readBy: { type: [String], default: [] }
  },
  { timestamps: true }
);

export default mongoose.model("Notification", notificationSchema);
