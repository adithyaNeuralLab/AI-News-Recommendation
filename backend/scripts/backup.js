import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Publisher from "../models/Publisher.js";
import Comment from "../models/Comment.js";
import Feedback from "../models/Feedback.js";
import FeatureFlag from "../models/FeatureFlag.js";
import Collection from "../models/Collection.js";
import Annotation from "../models/Annotation.js";
import { logger } from "../utils/logger.js";

const resolvedDir = typeof __dirname !== "undefined"
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url));

export function computeBackupChecksum(collectionsObj) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(collectionsObj || {}))
    .digest("hex");
}

/**
 * Remove backup snapshots older than `retentionDays`.
 */
export function pruneOldBackups(outDir, retentionDays = 14, nowMs = Date.now()) {
  if (!fs.existsSync(outDir)) return { removed: [] };
  const maxAgeMs = Math.max(1, Number(retentionDays) || 14) * 24 * 60 * 60 * 1000;
  const removed = [];
  for (const name of fs.readdirSync(outDir)) {
    if (!/^ainewshub-backup-.*\.json$/.test(name)) continue;
    const full = path.join(outDir, name);
    try {
      const stat = fs.statSync(full);
      if (nowMs - stat.mtimeMs > maxAgeMs) {
        fs.unlinkSync(full);
        removed.push(name);
      }
    } catch {
      // Ignore concurrent deletion
    }
  }
  return { removed };
}

/**
 * Optional S3 upload when BACKUP_S3_BUCKET is configured (dynamically loads @aws-sdk/client-s3).
 */
export async function uploadBackupToS3(filePath, { bucket, region = "ap-south-1", prefix = "ainewshub-backups" } = {}) {
  const cleanBucket = String(bucket || process.env.BACKUP_S3_BUCKET || "").trim();
  if (!cleanBucket) return { uploaded: false, reason: "s3_not_configured" };

  try {
    const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
    const client = new S3Client({ region: region || process.env.BACKUP_S3_REGION || "ap-south-1" });
    const key = `${String(prefix || "ainewshub-backups").replace(/\/$/, "")}/${path.basename(filePath)}`;
    await client.send(
      new PutObjectCommand({
        Bucket: cleanBucket,
        Key: key,
        Body: fs.readFileSync(filePath),
        ContentType: "application/json"
      })
    );
    logger.info("backup_s3_uploaded", { bucket: cleanBucket, key });
    return { uploaded: true, bucket: cleanBucket, key };
  } catch (err) {
    logger.warn("backup_s3_upload_failed_local_retained", { error: err.message });
    return { uploaded: false, reason: err.message };
  }
}

/**
 * Export MongoDB collections to a timestamped, SHA-256 verified JSON backup file
 * with retention pruning and optional S3 upload.
 */
export async function exportBackupSnapshot(
  outDir = path.resolve(resolvedDir, "../backups"),
  {
    retentionDays = Number.parseInt(process.env.BACKUP_RETENTION_DAYS || "14", 10) || 14,
    s3Bucket = process.env.BACKUP_S3_BUCKET || ""
  } = {}
) {
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filePath = path.join(outDir, `ainewshub-backup-${stamp}.json`);

  const [users, news, interactions, publishers, comments, feedback, featureFlags, collections, annotations] =
    await Promise.all([
      User.find().select("-passwordHash -passwordSalt").lean(),
      News.find().lean(),
      Interaction.find().lean(),
      Publisher.find().lean(),
      Comment.find().lean(),
      Feedback.find().lean(),
      FeatureFlag.find().lean(),
      Collection.find().lean(),
      Annotation.find().lean()
    ]);

  const collectionsPayload = {
    users,
    news,
    interactions,
    publishers,
    comments,
    feedback,
    featureFlags,
    collections,
    annotations
  };
  const checksum = computeBackupChecksum(collectionsPayload);

  const payload = {
    version: "3.14.0",
    exportedAt: new Date().toISOString(),
    checksumAlgorithm: "sha256",
    checksum,
    counts: Object.fromEntries(
      Object.entries(collectionsPayload).map(([k, arr]) => [k, arr.length])
    ),
    collections: collectionsPayload
  };

  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  const pruned = pruneOldBackups(outDir, retentionDays);
  const s3 = await uploadBackupToS3(filePath, { bucket: s3Bucket });

  return { filePath, checksum, counts: payload.counts, pruned: pruned.removed, s3 };
}

let backupTimer = null;

export function startBackupScheduler(intervalHours = 24) {
  if (backupTimer) return backupTimer;
  const ms = Math.max(1, Number(intervalHours) || 24) * 60 * 60 * 1000;
  backupTimer = setInterval(() => {
    exportBackupSnapshot().catch(err => logger.warn("backup_scheduler_error", { error: err.message }));
  }, ms);
  backupTimer.unref?.();
  return backupTimer;
}

export function stopBackupScheduler() {
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("backup.js");
if (isDirectRun) {
  connectDB()
    .then(() => exportBackupSnapshot())
    .then(res => {
      console.log("Backup created:", res);
      return disconnectDB();
    })
    .catch(async err => {
      console.error("Backup failed:", err.message);
      await disconnectDB();
      process.exit(1);
    });
}
