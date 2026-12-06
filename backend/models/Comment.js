import mongoose from "mongoose";

const commentSchema = new mongoose.Schema(
  {
    commentId: { type: String, unique: true, required: true, index: true },
    newsId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    userName: { type: String, required: true, trim: true, maxlength: 80 },
    parentId: { type: String, default: "" },
    body: { type: String, required: true, trim: true, maxlength: 1000 },
    reactions: {
      insightful: { type: Number, default: 0 },
      agree: { type: Number, default: 0 },
      surprising: { type: Number, default: 0 },
      concern: { type: Number, default: 0 }
    },
    reported: { type: Boolean, default: false },
    reportReason: { type: String, default: "", maxlength: 300 },
    status: { type: String, enum: ["visible", "hidden"], default: "visible" }
  },
  { timestamps: true }
);

export default mongoose.model("Comment", commentSchema);
