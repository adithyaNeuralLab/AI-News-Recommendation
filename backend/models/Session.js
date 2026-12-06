import mongoose from "mongoose";

const sessionSchema = new mongoose.Schema(
  {
    sessionId: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, index: true },
    userAgent: { type: String, default: "Browser", maxlength: 300 },
    ip: { type: String, default: "127.0.0.1", maxlength: 80 },
    expiresAt: { type: Date, required: true, index: true },
    revoked: { type: Boolean, default: false }
  },
  { timestamps: true }
);

export default mongoose.model("Session", sessionSchema);
