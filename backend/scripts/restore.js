import fs from "fs";
import path from "path";
import { connectDB, disconnectDB } from "../config/db.js";
import { computeBackupChecksum } from "./backup.js";
import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Publisher from "../models/Publisher.js";
import Comment from "../models/Comment.js";
import Feedback from "../models/Feedback.js";
import FeatureFlag from "../models/FeatureFlag.js";
import Collection from "../models/Collection.js";
import Annotation from "../models/Annotation.js";

const MODEL_MAP = {
  users: { model: User, key: "userId" },
  news: { model: News, key: "newsId" },
  interactions: { model: Interaction, key: "_id" },
  publishers: { model: Publisher, key: "publisherId" },
  comments: { model: Comment, key: "commentId" },
  feedback: { model: Feedback, key: "_id" },
  featureFlags: { model: FeatureFlag, key: "key" },
  collections: { model: Collection, key: "collectionId" },
  annotations: { model: Annotation, key: "annotationId" }
};

/**
 * Validate a backup snapshot file structure and SHA-256 checksum before restoring.
 */
export function verifyBackupFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Backup file not found: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || !parsed.collections || typeof parsed.collections !== "object") {
    throw new Error("Invalid backup file format: missing 'collections' object");
  }

  let checksumValid = true;
  if (parsed.checksum) {
    const computed = computeBackupChecksum(parsed.collections);
    checksumValid = computed === parsed.checksum;
    if (!checksumValid) {
      throw new Error(`Backup integrity check failed: checksum mismatch (expected ${parsed.checksum}, got ${computed})`);
    }
  }

  const summary = {};
  for (const [name, docs] of Object.entries(parsed.collections)) {
    if (!Array.isArray(docs)) {
      throw new Error(`Invalid backup collection '${name}': expected array`);
    }
    summary[name] = docs.length;
  }

  return {
    version: parsed.version || "unknown",
    exportedAt: parsed.exportedAt || null,
    checksumVerified: Boolean(parsed.checksum && checksumValid),
    counts: summary,
    payload: parsed
  };
}

/**
 * Verified restore supporting `--dry-run` (default safe mode) and live upsert restore.
 */
export async function restoreBackupSnapshot(filePath, { dryRun = true } = {}) {
  const verified = verifyBackupFile(filePath);
  const report = {
    filePath: path.resolve(filePath),
    dryRun: Boolean(dryRun),
    version: verified.version,
    exportedAt: verified.exportedAt,
    checksumVerified: verified.checksumVerified,
    collections: {}
  };

  for (const [name, docs] of Object.entries(verified.payload.collections)) {
    const mapping = MODEL_MAP[name];
    if (!mapping) continue;

    if (dryRun) {
      report.collections[name] = { plannedUpserts: docs.length, applied: 0 };
      continue;
    }

    let applied = 0;
    for (const doc of docs) {
      const { _id, ...rest } = doc;
      const filter = mapping.key === "_id" ? { _id } : { [mapping.key]: doc[mapping.key] };
      if (!filter[mapping.key]) continue;
      await mapping.model.updateOne(filter, { $setOnInsert: rest }, { upsert: true });
      applied += 1;
    }
    report.collections[name] = { plannedUpserts: docs.length, applied };
  }

  return report;
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("restore.js");
if (isDirectRun) {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const dryRun = !apply || args.includes("--dry-run");
  const fileArg = args.find(a => !a.startsWith("--"));

  if (!fileArg) {
    console.error("Usage: node scripts/restore.js <path-to-backup.json> [--dry-run | --apply]");
    process.exit(1);
  }

  (async () => {
    if (!dryRun) await connectDB();
    const result = await restoreBackupSnapshot(fileArg, { dryRun });
    console.log(JSON.stringify(result, null, 2));
    if (!dryRun) await disconnectDB();
  })().catch(async err => {
    console.error("Restore failed:", err.message);
    await disconnectDB().catch(() => {});
    process.exit(1);
  });
}
