import mongoose from "mongoose";

const factCheckSchema = new mongoose.Schema(
  {
    factCheckId: { type: String, unique: true, required: true, index: true },
    claimText: { type: String, required: true, trim: true, maxlength: 500 },
    keywords: { type: [String], default: [], index: true },
    verdict: {
      type: String,
      enum: ["True", "Mostly True", "Half True", "Misleading", "False", "Unverified"],
      required: true
    },
    publisher: { type: String, required: true, trim: true, maxlength: 120 },
    url: { type: String, default: "#", trim: true, maxlength: 1000 },
    reviewedAt: { type: Date, default: Date.now },
    notes: { type: String, default: "", trim: true, maxlength: 1000 }
  },
  {
    timestamps: true,
    collection: "FactChecks"
  }
);

export default mongoose.model("FactCheck", factCheckSchema);
