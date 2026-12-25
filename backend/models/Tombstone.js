import mongoose from "mongoose";

const tombstoneSchema = new mongoose.Schema(
  {
    newsId: { type: String, unique: true, required: true, index: true },
    title: { type: String, default: "", maxlength: 300 },
    action: {
      type: String,
      enum: ["unpublished", "flagged", "deleted"],
      default: "unpublished",
      index: true
    },
    reason: { type: String, default: "", maxlength: 500 },
    actorUserId: { type: String, default: "", maxlength: 64 },
    actorName: { type: String, default: "", maxlength: 120 }
  },
  { timestamps: true }
);

tombstoneSchema.index({ updatedAt: -1 });

export default mongoose.model("Tombstone", tombstoneSchema);
