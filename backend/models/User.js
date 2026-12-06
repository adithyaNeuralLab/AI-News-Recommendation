import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    userId: { type: String, unique: true, required: true, index: true },
    name: { type: String, required: true },
    email: { type: String, required: true },
    interests: { type: [String], default: [] }
  },
  { timestamps: true }
);

export default mongoose.model("User", userSchema);
