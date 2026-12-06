import mongoose from "mongoose";

const feedbackSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },
    newsId: { type: String, required: true, index: true },
    publisher: { type: String, default: "" },
    category: { type: String, default: "" },
    feedbackType: {
      type: String,
      enum: ["relevant", "not_interested", "fewer_like_this", "block_publisher"],
      required: true
    }
  },
  { timestamps: true }
);

export default mongoose.model("Feedback", feedbackSchema);
