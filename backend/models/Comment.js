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
    status: {
      type: String,
      enum: ["visible", "hidden", "shadow_hidden"],
      default: "visible",
      index: true
    },
    shadowBanned: { type: Boolean, default: false, index: true },
    moderation: {
      score: { type: Number, default: 0, min: 0, max: 1 },
      toxicityScore: { type: Number, default: 0, min: 0, max: 1 },
      profanityScore: { type: Number, default: 0, min: 0, max: 1 },
      spamScore: { type: Number, default: 0, min: 0, max: 1 },
      flags: { type: [String], default: [] },
      matchedTerms: { type: [String], default: [] },
      provider: { type: String, default: "local-rules" },
      autoHidden: { type: Boolean, default: false },
      evaluatedAt: { type: Date, default: null }
    },
    appeal: {
      status: {
        type: String,
        enum: ["none", "pending", "approved", "rejected"],
        default: "none",
        index: true
      },
      reason: { type: String, default: "", maxlength: 500 },
      submittedAt: { type: Date, default: null },
      reviewedBy: { type: String, default: "" },
      reviewedByName: { type: String, default: "" },
      decisionNote: { type: String, default: "", maxlength: 500 },
      reviewedAt: { type: Date, default: null }
    }
  },
  { timestamps: true }
);

commentSchema.index({ newsId: 1, status: 1, createdAt: -1, _id: -1 });
commentSchema.index(
  { "appeal.status": 1, "appeal.submittedAt": -1 },
  { partialFilterExpression: { "appeal.status": "pending" }, name: "comment_pending_appeals_partial" }
);

export default mongoose.model("Comment", commentSchema);
