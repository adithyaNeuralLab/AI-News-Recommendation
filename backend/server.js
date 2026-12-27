import { exec } from "child_process";
import sea from "node:sea";
import { loadConfig } from "./config/env.js";
import { connectDB, disconnectDB } from "./config/db.js";
import { createApp } from "./app.js";
import { seedIfEmpty } from "./scripts/seed.js";
import { startRssScheduler, stopRssScheduler } from "./services/rssService.js";
import { startReputationScheduler, stopReputationScheduler } from "./services/reputationService.js";
import {
  startNotificationRetryWorker,
  stopNotificationRetryWorker
} from "./services/notificationDispatcher.js";
import {
  startWeeklyReportScheduler,
  stopWeeklyReportScheduler
} from "./services/reportService.js";
import { initEventBusPubSub, shutdownEventBusPubSub } from "./services/eventBus.js";
import { initDefaultQueueProcessors, shutdownQueues } from "./services/queueService.js";
import { shutdownCacheService } from "./services/cacheService.js";
import {
  initOpenTelemetry,
  initSentry,
  shutdownOpenTelemetry
} from "./services/observabilityService.js";
import { startBackupScheduler, stopBackupScheduler } from "./scripts/backup.js";
import { logger } from "./utils/logger.js";

const config = loadConfig();
const app = createApp({
  frontendDir: config.frontendDir,
  clientUrl: config.clientUrl,
  port: config.port
});

function openBrowserOnce(url) {
  if (process.platform !== "win32") return;
  const runningAsExe = typeof sea?.isSea === "function" && sea.isSea();
  const shouldOpen =
    process.env.OPEN_BROWSER === "true" ||
    process.argv.includes("--open") ||
    (runningAsExe && process.env.OPEN_BROWSER !== "false");
  if (!shouldOpen) return;
  exec(`cmd /c start "" "${url}"`);
}

let server;

async function startServer() {
  await Promise.all([initOpenTelemetry(), initSentry()]);
  await connectDB(config.mongoUri);

  if (config.autoSeed) {
    await seedIfEmpty();
  }

  if (config.enableScheduler) {
    startRssScheduler(config.rssIntervalMinutes);
  }

  if (config.enableReputationScheduler) {
    startReputationScheduler(config.reputationIntervalHours);
  }

  if (config.enableWeeklyAdminReport) {
    startWeeklyReportScheduler(config.weeklyReportIntervalHours);
  }

  if (config.enableBackupScheduler) {
    startBackupScheduler(config.backupIntervalHours);
  }

  startNotificationRetryWorker();
  await initEventBusPubSub();
  await initDefaultQueueProcessors();

  server = app.listen(config.port, () => {
    const url = `http://localhost:${config.port}`;
    console.log(`AI NewsHub v3.14.0 running at ${url}`);
    logger.info("server_started", { port: config.port, url });
    openBrowserOnce(url);
  });
}

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  stopRssScheduler();
  stopReputationScheduler();
  stopWeeklyReportScheduler();
  stopBackupScheduler();
  stopNotificationRetryWorker();
  await Promise.allSettled([
    shutdownQueues(),
    shutdownEventBusPubSub(),
    shutdownCacheService(),
    shutdownOpenTelemetry()
  ]);
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
  await disconnectDB();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

startServer().catch(error => {
  console.error("Failed to start server:", error.message);
  process.exit(1);
});
