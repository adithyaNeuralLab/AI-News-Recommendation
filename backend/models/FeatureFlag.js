import mongoose from "mongoose";

const featureFlagSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      unique: true,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 80,
      index: true
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: "", trim: true, maxlength: 400 },
    enabled: { type: Boolean, default: true, index: true },
    rolloutPercentage: { type: Number, default: 100, min: 0, max: 100 },
    targetRoles: {
      type: [String],
      enum: ["reader", "editor", "admin"],
      default: []
    },
    updatedBy: { type: String, default: "system", maxlength: 80 }
  },
  { timestamps: true }
);

export default mongoose.model("FeatureFlag", featureFlagSchema);
