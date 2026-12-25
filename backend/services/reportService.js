import Comment from "../models/Comment.js";
import Publisher from "../models/Publisher.js";
import Tombstone from "../models/Tombstone.js";
import User from "../models/User.js";
import { getFullAdminAnalytics } from "./adminAnalyticsService.js";
import { sendMail } from "./mailService.js";
import { recordAuditEvent } from "./auditService.js";
import { renderEmailTemplate } from "../templates/index.js";
import { logger } from "../utils/logger.js";

/**
 * Compile the weekly executive & moderation metrics payload.
 */
export async function buildWeeklyAdminReportData({ days = 7 } = {}) {
  const now = new Date();
  const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const [analytics, autoHiddenComments, openAppeals, activeTakedowns, failingFeeds] =
    await Promise.all([
      getFullAdminAnalytics({ from: from.toISOString(), to: now.toISOString(), weeks: 4, limit: 5 }),
      Comment.countDocuments({ "moderation.autoHidden": true, createdAt: { $gte: from } }),
      Comment.countDocuments({ "appeal.status": "pending" }),
      Tombstone.countDocuments(),
      Publisher.countDocuments({
        $or: [
          { "ingestionHealth.autoDisabled": true },
          { "ingestionHealth.consecutiveFailures": { $gte: 2 } }
        ]
      })
    ]);

  const stages = analytics.funnel?.stages || [];
  const funnelSummary = stages.map(s => `${s.label}: ${s.count}`).join(" -> ");
  const topTopics = (analytics.topContent?.topTopics || [])
    .slice(0, 3)
    .map(t => `${t.topic} (${t.articleCount})`)
    .join(", ");
  const topPubs = (analytics.topContent?.topPublishers || [])
    .slice(0, 3)
    .map(p => `${p.publisher} (${p.engagements} engagements)`)
    .join(", ");

  return {
    periodLabel: `${from.toISOString().slice(0, 10)} to ${now.toISOString().slice(0, 10)}`,
    dau: analytics.activeUsers.dau,
    wau: analytics.activeUsers.wau,
    mau: analytics.activeUsers.mau,
    avgSessionSeconds: analytics.segments.sessionLength.avgSeconds,
    funnelSummary: funnelSummary || "No funnel activity recorded",
    autoHiddenComments,
    openAppeals,
    activeTakedowns,
    failingFeeds,
    topHighlights: `Topics: ${topTopics || "N/A"} | Publishers: ${topPubs || "N/A"}`
  };
}

/**
 * Send weekly executive & moderation email summary to all admin accounts.
 */
export async function sendWeeklyAdminReport({ baseUrl = "http://localhost:5000", req = null } = {}) {
  const [report, admins] = await Promise.all([
    buildWeeklyAdminReportData({ days: 7 }),
    User.find({ role: "admin" }).select("userId name email").lean()
  ]);

  const deliveries = [];
  for (const admin of admins) {
    if (!admin.email) continue;
    const { html, text } = renderEmailTemplate("weeklyAdminReport", {
      adminName: admin.name || "Admin",
      ...report,
      appUrl: `${baseUrl.replace(/\/$/, "")}/?tab=admin`
    });

    const result = await sendMail({
      to: admin.email,
      subject: `AI NewsHub Weekly Admin Report (${report.periodLabel})`,
      html,
      text
    }).catch(err => ({ ok: false, error: err.message }));

    deliveries.push({
      userId: admin.userId,
      email: admin.email,
      mode: result?.mode || "console",
      sent: result?.ok !== false
    });
  }

  await recordAuditEvent({
    req,
    action: "weekly_admin_report_sent",
    targetType: "report",
    targetId: report.periodLabel,
    diff: { recipients: deliveries.length }
  });

  logger.info("weekly_admin_report_sent", { recipients: deliveries.length });
  return { report, deliveries };
}

let weeklyReportTimer = null;

export function startWeeklyReportScheduler(intervalHours = 168) {
  if (weeklyReportTimer) return weeklyReportTimer;
  const ms = Math.max(1, Number(intervalHours) || 168) * 60 * 60 * 1000;
  weeklyReportTimer = setInterval(() => {
    sendWeeklyAdminReport().catch(err =>
      logger.warn("weekly_report_scheduler_error", { error: err.message })
    );
  }, ms);
  weeklyReportTimer.unref?.();
  return weeklyReportTimer;
}

export function stopWeeklyReportScheduler() {
  if (weeklyReportTimer) {
    clearInterval(weeklyReportTimer);
    weeklyReportTimer = null;
  }
}
