import dotenv from "dotenv";
import { connectDB, disconnectDB } from "../config/db.js";
import { runLiveRecsysEvaluation } from "../services/evaluationService.js";

dotenv.config();

function parseArgs(argv = []) {
  let k = 5;
  let json = false;
  for (const arg of argv) {
    if (arg.startsWith("--k=")) {
      const parsed = Number.parseInt(arg.slice(4), 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 25) k = parsed;
    } else if (arg === "--json") {
      json = true;
    }
  }
  return { k, json };
}

async function main() {
  const { k, json } = parseArgs(process.argv.slice(2));
  await connectDB();

  try {
    const report = await runLiveRecsysEvaluation({ k });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    console.log(`\nAI NewsHub RecSys Offline Evaluation (k=${report.k})`);
    console.log(`Evaluated Users: ${report.usersEvaluated} | Catalog Size: ${report.catalogSize}`);
    console.log("-".repeat(86));
    console.log(
      "Model".padEnd(34),
      `P@${k}`.padStart(8),
      `R@${k}`.padStart(8),
      `NDCG@${k}`.padStart(10),
      "Coverage".padStart(10),
      "Diversity".padStart(10)
    );
    console.log("-".repeat(86));

    for (const arm of ["A", "B", "C"]) {
      const m = report.models[arm];
      if (!m) continue;
      console.log(
        m.label.padEnd(34),
        m.precisionAtK.toFixed(4).padStart(8),
        m.recallAtK.toFixed(4).padStart(8),
        m.ndcgAtK.toFixed(4).padStart(10),
        m.coverage.toFixed(4).padStart(10),
        m.diversity.toFixed(4).padStart(10)
      );
    }
    console.log("-".repeat(86));
  } finally {
    await disconnectDB();
  }
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("evaluate-recsys.js");
if (isDirectRun) {
  main().catch(error => {
    console.error("RecSys evaluation failed:", error.message);
    process.exit(1);
  });
}
