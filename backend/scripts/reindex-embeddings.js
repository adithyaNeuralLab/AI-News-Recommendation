import dotenv from "dotenv";
import { connectDB, disconnectDB } from "../config/db.js";
import News from "../models/News.js";
import {
  buildArticleEmbeddingText,
  generateEmbeddingsBatch,
  getEmbeddingConfig
} from "../services/embeddingService.js";

dotenv.config();

/**
 * Back-fill missing (or all, when force=true) article embeddings in batches.
 */
export async function reindexEmbeddings({ batchSize = 25, force = false, silent = false } = {}) {
  const safeBatchSize = Math.max(1, Math.min(200, Number.parseInt(String(batchSize), 10) || 25));
  const cfg = getEmbeddingConfig();

  const query = force
    ? {}
    : {
        $or: [
          { embedding: { $exists: false } },
          { embedding: { $size: 0 } },
          { embeddingModel: { $in: ["", null] } }
        ]
      };

  const totalCandidates = await News.countDocuments(query);
  if (totalCandidates === 0) {
    if (!silent) {
      console.log("All articles already have embeddings. Use --force to re-embed everything.");
    }
    return { total: 0, updated: 0, batches: 0, model: cfg.model, fallback: false };
  }

  let updated = 0;
  let batches = 0;
  let lastModel = cfg.model;
  let usedFallback = false;

  // Snapshot IDs up front so updating embedding fields never skips items when paginating
  const idDocs = await News.find(query).select("_id").sort({ publishedAt: -1 }).lean();
  const allIds = idDocs.map(d => d._id);

  for (let offset = 0; offset < allIds.length; offset += safeBatchSize) {
    const batchIds = allIds.slice(offset, offset + safeBatchSize);
    const docs = await News.find({ _id: { $in: batchIds } })
      .select("_id newsId title description content keywords category")
      .lean();

    if (docs.length === 0) continue;

    const texts = docs.map(doc => buildArticleEmbeddingText(doc));
    const embedded = await generateEmbeddingsBatch(texts);
    lastModel = embedded.model;
    usedFallback = usedFallback || embedded.fallback;

    const ops = docs.map((doc, idx) => ({
      updateOne: {
        filter: { _id: doc._id },
        update: {
          $set: {
            embedding: embedded.vectors[idx] || [],
            embeddingModel: embedded.model
          }
        }
      }
    }));

    if (ops.length > 0) {
      const bulkRes = await News.bulkWrite(ops, { ordered: false });
      updated += bulkRes.modifiedCount || ops.length;
    }

    batches++;
    if (!silent) {
      console.log(
        `Batch ${batches}: embedded ${Math.min(offset + docs.length, allIds.length)}/${allIds.length} articles (model: ${embedded.model}${embedded.fallback ? " [fallback]" : ""})`
      );
    }
  }

  return {
    total: allIds.length,
    updated,
    batches,
    model: lastModel,
    fallback: usedFallback
  };
}

function parseCliArgs(argv) {
  const args = { batchSize: 25, force: false };
  for (const arg of argv) {
    if (arg === "--force" || arg === "-f") {
      args.force = true;
    } else if (arg.startsWith("--batch-size=")) {
      const val = Number.parseInt(arg.split("=")[1], 10);
      if (Number.isFinite(val) && val > 0) args.batchSize = val;
    }
  }
  return args;
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("reindex-embeddings.js");
if (isDirectRun) {
  const { batchSize, force } = parseCliArgs(process.argv.slice(2));
  connectDB()
    .then(() => reindexEmbeddings({ batchSize, force }))
    .then(summary => {
      console.log("Embedding reindex complete:", summary);
      return disconnectDB();
    })
    .catch(async error => {
      console.error("Embedding reindex failed:", error.message);
      await disconnectDB();
      process.exit(1);
    });
}
