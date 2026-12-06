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

const resolvedDir = typeof __dirname !== "undefined"
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url));

/**
 * Export all core MongoDB collections to a timestamped JSON backup file.
 */
export async function exportBackupSnapshot(outDir = path.resolve(resolvedDir, "../backups")) {
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filePath = path.join(outDir, `ainewshub-backup-${stamp}.json`);

  const [users, news, interactions, publishers, comments, feedback] = await Promise.all([
    User.find().select("-passwordHash -passwordSalt").lean(),
    News.find().lean(),
    Interaction.find().lean(),
    Publisher.find().lean(),
    Comment.find().lean(),
    Feedback.find().lean()
  ]);

  const payload = {
    version: "3.0.0",
    exportedAt: new Date().toISOString(),
    counts: {
      users: users.length,
      news: news.length,
      interactions: interactions.length,
      publishers: publishers.length,
      comments: comments.length,
      feedback: feedback.length
    },
    collections: { users, news, interactions, publishers, comments, feedback }
  };

  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  return { filePath, counts: payload.counts };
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
