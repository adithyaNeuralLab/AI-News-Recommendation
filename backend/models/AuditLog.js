import mongoose from "mongoose";

const ttlDays = Math.max(1, Number.parseInt(process.env.AUDIT_LOG_TTL_DAYS || "90", 10) || 90);
const ttlSeconds = ttlDays * 24 * 60 * 60;

const auditLogSchema = new mongoose.Schema(
  {
    auditId: { type: String, unique: true, required: true, index: true },
    action: { type: String, required: true, trim: true, maxlength: 80, index: true },
    actorUserId: { type: String, default: "", trim: true, maxlength: 64, index: true },
    actorName: { type: String, default: "", trim: true, maxlength: 120 },
    actorRole: { type: String, default: "anonymous", trim: true, maxlength: 32 },
    targetType: { type: String, default: "", trim: true, maxlength: 60, index: true },
    targetId: { type: String, default: "", trim: true, maxlength: 120 },
    status: {
      type: String,
      enum: ["success", "failure", "blocked"],
      default: "success",
      index: true
    },
    ip: { type: String, default: "", trim: true, maxlength: 80 },
    userAgent: { type: String, default: "", trim: true, maxlength: 300 },
    diff: { type: mongoose.Schema.Types.Mixed, default: null },
    createdAt: { type: Date, default: Date.now, expires: ttlSeconds }
  },
  { collection: "AuditLogs", versionKey: false }
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

export default mongoose.model("AuditLog", auditLogSchema);
