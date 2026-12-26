import dotenv from "dotenv";
import { connectDB, disconnectDB } from "../config/db.js";
import News from "../models/News.js";
import Comment from "../models/Comment.js";
import Interaction from "../models/Interaction.js";

dotenv.config();

function extractStage(plan) {
  if (!plan) return "UNKNOWN";
  if (plan.stage === "IXSCAN" || plan.stage === "COLLSCAN" || plan.stage === "TEXT_MATCH") {
    return `${plan.stage}${plan.indexName ? `(${plan.indexName})` : ""}`;
  }
  if (plan.inputStage) return `${plan.stage} -> ${extractStage(plan.inputStage)}`;
  if (Array.isArray(plan.inputStages) && plan.inputStages.length) {
    return `${plan.stage} -> [${plan.inputStages.map(extractStage).join(", ")}]`;
  }
  return plan.stage;
}

async function inspectQuery(label, query) {
  const explained = await query.explain("executionStats");
  const stats = explained.executionStats || {};
  const win = explained.queryPlanner?.winningPlan;
  return {
    label,
    plan: extractStage(win),
    nReturned: stats.nReturned ?? 0,
    totalKeysExamined: stats.totalKeysExamined ?? 0,
    totalDocsExamined: stats.totalDocsExamined ?? 0,
    executionTimeMillis: stats.executionTimeMillis ?? 0
  };
}

async function runExplainAudit() {
  await connectDB();
  await Promise.all([News.syncIndexes(), Comment.syncIndexes(), Interaction.syncIndexes()]);

  const reports = [
    await inspectQuery(
      "Feed Keyset (newest)",
      News.find({ "takedown.status": { $ne: "unpublished" }, moderationStatus: { $ne: "removed" } })
        .select("newsId title source category publishedAt")
        .sort({ publishedAt: -1, _id: -1 })
        .limit(20)
        .lean()
    ),
    await inspectQuery(
      "Category + PublishedAt Feed",
      News.find({ category: "Technology" })
        .select("newsId title publishedAt")
        .sort({ publishedAt: -1, _id: -1 })
        .limit(20)
        .lean()
    ),
    await inspectQuery(
      "Breaking News Partial Index",
      News.find({ isBreaking: true })
        .select("newsId title publishedAt")
        .sort({ publishedAt: -1 })
        .limit(10)
        .lean()
    ),
    await inspectQuery(
      "Comments Keyset by newsId",
      Comment.find({ newsId: "N101", status: "visible" })
        .select("commentId userName body createdAt")
        .sort({ createdAt: -1, _id: -1 })
        .limit(25)
        .lean()
    ),
    await inspectQuery(
      "Interactions Time Range (DAU/WAU)",
      Interaction.find({ timestamp: { $gte: new Date(Date.now() - 7 * 86400000) } })
        .select("userId newsId action timestamp")
        .sort({ timestamp: -1 })
        .limit(100)
        .lean()
    )
  ];

  console.table(reports);
  await disconnectDB();
}

runExplainAudit().catch(async err => {
  console.error("Explain audit failed:", err.message);
  await disconnectDB();
  process.exit(1);
});
