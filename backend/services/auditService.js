import mongoose from "mongoose";
import AuditLog from "../models/AuditLog.js";

function extractRequestMeta(req) {
  if (!req) return { ip: "", userAgent: "" };
  const forwarded = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  return {
    ip: String(forwarded || req.ip || "127.0.0.1").slice(0, 80),
    userAgent: String(req.get?.("user-agent") || req.headers?.["user-agent"] || "").slice(0, 300)
  };
}

/**
 * Persist an immutable security / administrative audit entry in AuditLogs (TTL-governed).
 */
export async function recordAuditEvent({
  req = null,
  action,
  actorUserId = "",
  actorName = "",
  actorRole = "",
  targetType = "",
  targetId = "",
  status = "success",
  diff = null
}) {
  if (!action || mongoose.connection?.readyState !== 1) return null;
  const meta = extractRequestMeta(req);

  try {
    return await AuditLog.create({
      auditId: `AUD${Date.now()}${Math.floor(Math.random() * 10000)}`,
      action: String(action).slice(0, 80),
      actorUserId: String(actorUserId || req?.authUser?.userId || "").slice(0, 64),
      actorName: String(actorName || req?.authUser?.name || "").slice(0, 120),
      actorRole: String(actorRole || req?.authUser?.role || "anonymous").slice(0, 32),
      targetType: String(targetType || "").slice(0, 60),
      targetId: String(targetId || "").slice(0, 120),
      status: ["success", "failure", "blocked"].includes(status) ? status : "success",
      ip: meta.ip,
      userAgent: meta.userAgent,
      diff
    });
  } catch {
    return null;
  }
}

export async function queryAuditLogs({
  action = "",
  actorUserId = "",
  targetType = "",
  status = "",
  limit = 100
} = {}) {
  const filter = {};
  if (action) filter.action = String(action);
  if (actorUserId) filter.actorUserId = String(actorUserId);
  if (targetType) filter.targetType = String(targetType);
  if (status) filter.status = String(status);

  return AuditLog.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(500, Number(limit) || 100)))
    .lean();
}

function escapeCsvCell(val) {
  let str = typeof val === "object" && val !== null ? JSON.stringify(val) : String(val ?? "");
  // Neutralize CSV formula injection (Excel/Sheets)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replaceAll('"', '""')}"`;
}

export function exportAuditLogsCsv(logs = []) {
  const headers = [
    "auditId",
    "createdAt",
    "action",
    "status",
    "actorUserId",
    "actorName",
    "actorRole",
    "targetType",
    "targetId",
    "ip",
    "userAgent",
    "diff"
  ];
  const rows = [headers.join(",")];
  for (const log of logs) {
    rows.push(
      headers
        .map(h => {
          const val = h === "createdAt" && log[h] ? new Date(log[h]).toISOString() : log[h];
          return escapeCsvCell(val);
        })
        .join(",")
    );
  }
  return rows.join("\n");
}
