import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const resolvedDir = typeof __dirname !== "undefined"
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url));

/**
 * Resolve runtime directories cleanly for both source execution and Node SEA executable.
 */
export function resolveRuntimePaths() {
  const execDir = path.dirname(process.execPath);
  const candidateFrontendFromExec = path.join(execDir, "frontend");
  const candidateFrontendFromCwd = path.resolve(process.cwd(), "frontend");
  const candidateFrontendFromRepo = path.resolve(resolvedDir, "../../frontend");

  const frontendDir = [
    candidateFrontendFromExec,
    candidateFrontendFromCwd,
    candidateFrontendFromRepo
  ].find(dir => fs.existsSync(dir)) || candidateFrontendFromRepo;

  const envFromExec = path.join(execDir, ".env");
  const envFromCwd = path.resolve(process.cwd(), ".env");
  const envFromBackend = path.resolve(resolvedDir, "../.env");
  const envPath = [envFromExec, envFromCwd, envFromBackend].find(p => fs.existsSync(p)) || envFromBackend;

  return { frontendDir, envPath, execDir };
}

/**
 * Load and validate application configuration from environment variables.
 */
export function loadConfig() {
  const { frontendDir, envPath, execDir } = resolveRuntimePaths();

  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  } else {
    dotenv.config();
  }

  const portNum = Number.parseInt(process.env.PORT || "5000", 10);
  const port = Number.isInteger(portNum) && portNum > 0 && portNum <= 65535 ? portNum : 5000;

  return {
    port,
    mongoUri: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/news_recommendation",
    newsApiKey: (process.env.NEWS_API_KEY || "").trim(),
    clientUrl: (process.env.CLIENT_URL || `http://localhost:${port}`).trim(),
    nodeEnv: process.env.NODE_ENV || "development",
    autoSeed: process.env.AUTO_SEED !== "false",
    frontendDir,
    execDir
  };
}
