import crypto from "crypto";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const resolvedDir = typeof __dirname !== "undefined"
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url));

let runtimeSessionSecret = "";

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

  if (!runtimeSessionSecret) {
    runtimeSessionSecret =
      (process.env.SESSION_SECRET || "").trim() || crypto.randomBytes(32).toString("hex");
  }

  const rssMinutes = Number.parseInt(process.env.RSS_INTERVAL_MINUTES || "30", 10);
  const llmQuota = Number.parseInt(process.env.LLM_DAILY_QUOTA || "30", 10);
  const llmTimeoutMs = Number.parseInt(process.env.LLM_TIMEOUT_MS || "20000", 10);
  const llmCacheTtlDays = Number.parseInt(process.env.LLM_CACHE_TTL_DAYS || "7", 10);
  const reputationHours = Number.parseInt(process.env.REPUTATION_INTERVAL_HOURS || "24", 10);

  return {
    port,
    mongoUri: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/news_recommendation",
    newsApiKey: (process.env.NEWS_API_KEY || "").trim(),
    clientUrl: (process.env.CLIENT_URL || `http://localhost:${port}`).trim(),
    nodeEnv: process.env.NODE_ENV || "development",
    autoSeed: process.env.AUTO_SEED !== "false",
    enableScheduler: process.env.ENABLE_RSS_SCHEDULER !== "false",
    rssIntervalMinutes: Number.isFinite(rssMinutes) && rssMinutes >= 5 ? rssMinutes : 30,
    embeddingProvider: (process.env.EMBEDDING_PROVIDER || "local").trim().toLowerCase(),
    embeddingUrl: (process.env.EMBEDDING_URL || "").trim(),
    embeddingModel: (process.env.EMBEDDING_MODEL || "Xenova/all-MiniLM-L6-v2").trim(),
    embeddingApiKey: (process.env.EMBEDDING_API_KEY || "").trim(),
    atlasVectorIndex: (process.env.ATLAS_VECTOR_INDEX || "").trim(),
    llmProvider: (process.env.LLM_PROVIDER || "none").trim().toLowerCase(),
    llmModel: (process.env.LLM_MODEL || "").trim(),
    llmBaseUrl: (process.env.LLM_BASE_URL || "").trim(),
    llmApiKey: (process.env.LLM_API_KEY || "").trim(),
    llmDailyQuota: Number.isFinite(llmQuota) && llmQuota >= 1 ? llmQuota : 30,
    llmTimeoutMs: Number.isFinite(llmTimeoutMs) && llmTimeoutMs >= 1000 ? llmTimeoutMs : 20000,
    llmCacheTtlDays: Number.isFinite(llmCacheTtlDays) && llmCacheTtlDays >= 1 ? llmCacheTtlDays : 7,
    enableLlmEntities: process.env.ENABLE_LLM_ENTITIES !== "false",
    factCheckApiKey: (process.env.FACTCHECK_API_KEY || "").trim(),
    enableReputationScheduler: process.env.ENABLE_REPUTATION_SCHEDULER !== "false",
    reputationIntervalHours: Number.isFinite(reputationHours) && reputationHours >= 1 ? reputationHours : 24,
    vapidPublicKey: (process.env.VAPID_PUBLIC_KEY || "").trim(),
    vapidPrivateKey: (process.env.VAPID_PRIVATE_KEY || "").trim(),
    vapidSubject: (process.env.VAPID_SUBJECT || "mailto:admin@ainewshub.local").trim(),
    smtpHost: (process.env.SMTP_HOST || "").trim(),
    smtpPort: Number.parseInt(process.env.SMTP_PORT || "587", 10) || 587,
    smtpSecure: process.env.SMTP_SECURE === "true",
    smtpUser: (process.env.SMTP_USER || "").trim(),
    smtpPass: (process.env.SMTP_PASS || "").trim(),
    smtpFrom: (process.env.SMTP_FROM || "AI NewsHub <noreply@ainewshub.local>").trim(),
    emailUseEthereal: process.env.EMAIL_USE_ETHEREAL === "true",
    telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    telegramWebhookSecret: (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim(),
    telegramBotUsername: (process.env.TELEGRAM_BOT_USERNAME || "AINewsHubBot").trim(),
    requireAdmin2fa: process.env.REQUIRE_ADMIN_2FA === "true",
    authMaxFailedAttempts: Math.max(3, Number.parseInt(process.env.AUTH_MAX_FAILED_ATTEMPTS || "5", 10) || 5),
    authLockoutMinutes: Math.max(1, Number.parseInt(process.env.AUTH_LOCKOUT_MINUTES || "15", 10) || 15),
    auditLogTtlDays: Math.max(1, Number.parseInt(process.env.AUDIT_LOG_TTL_DAYS || "90", 10) || 90),
    googleClientId: (process.env.GOOGLE_CLIENT_ID || "").trim(),
    googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET || "").trim(),
    googleRedirectUri: (process.env.GOOGLE_REDIRECT_URI || "").trim(),
    githubClientId: (process.env.GITHUB_CLIENT_ID || "").trim(),
    githubClientSecret: (process.env.GITHUB_CLIENT_SECRET || "").trim(),
    githubRedirectUri: (process.env.GITHUB_REDIRECT_URI || "").trim(),
    webauthnRpId: (process.env.WEBAUTHN_RP_ID || "localhost").trim(),
    webauthnRpName: (process.env.WEBAUTHN_RP_NAME || "AI NewsHub").trim(),
    moderationAutoHideThreshold: Math.max(
      0.1,
      Math.min(1, Number.parseFloat(process.env.MODERATION_AUTO_HIDE_THRESHOLD || "0.7") || 0.7)
    ),
    enableLlmModeration: process.env.ENABLE_LLM_MODERATION === "true",
    rssMaxConsecutiveFailures: Math.max(
      2,
      Number.parseInt(process.env.RSS_MAX_CONSECUTIVE_FAILURES || "5", 10) || 5
    ),
    enableWeeklyAdminReport: process.env.ENABLE_WEEKLY_ADMIN_REPORT !== "false",
    weeklyReportIntervalHours: Math.max(
      1,
      Number.parseInt(process.env.WEEKLY_REPORT_INTERVAL_HOURS || "168", 10) || 168
    ),
    redisUrl: (process.env.REDIS_URL || "").trim(),
    cacheMaxEntries: Math.max(50, Number.parseInt(process.env.CACHE_MAX_ENTRIES || "500", 10) || 500),
    cacheDefaultTtlSeconds: Math.max(5, Number.parseInt(process.env.CACHE_DEFAULT_TTL_SECONDS || "60", 10) || 60),
    queueMaxAttempts: Math.max(1, Number.parseInt(process.env.QUEUE_MAX_ATTEMPTS || "3", 10) || 3),
    queueBackoffMs: Math.max(100, Number.parseInt(process.env.QUEUE_BACKOFF_MS || "1000", 10) || 1000),
    enableCompression: process.env.ENABLE_COMPRESSION !== "false",
    apiFreeRateLimitPerMin: Math.max(5, Number.parseInt(process.env.API_FREE_RATE_LIMIT_PER_MIN || "60", 10) || 60),
    apiProRateLimitPerMin: Math.max(60, Number.parseInt(process.env.API_PRO_RATE_LIMIT_PER_MIN || "600", 10) || 600),
    apiFreeDailyQuota: Math.max(50, Number.parseInt(process.env.API_FREE_DAILY_QUOTA || "1000", 10) || 1000),
    apiProDailyQuota: Math.max(500, Number.parseInt(process.env.API_PRO_DAILY_QUOTA || "50000", 10) || 50000),
    webhookMaxAttempts: Math.max(1, Number.parseInt(process.env.WEBHOOK_MAX_ATTEMPTS || "3", 10) || 3),
    webhookTimeoutMs: Math.max(1000, Number.parseInt(process.env.WEBHOOK_TIMEOUT_MS || "5000", 10) || 5000),
    otelExporterOtlpEndpoint: (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "").trim(),
    otelServiceName: (process.env.OTEL_SERVICE_NAME || "ai-newshub").trim(),
    sentryDsn: (process.env.SENTRY_DSN || "").trim(),
    sentryEnvironment: (process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || "development").trim(),
    enableBackupScheduler: process.env.ENABLE_BACKUP_SCHEDULER === "true",
    backupIntervalHours: Math.max(1, Number.parseInt(process.env.BACKUP_INTERVAL_HOURS || "24", 10) || 24),
    backupRetentionDays: Math.max(1, Number.parseInt(process.env.BACKUP_RETENTION_DAYS || "14", 10) || 14),
    backupS3Bucket: (process.env.BACKUP_S3_BUCKET || "").trim(),
    backupS3Region: (process.env.BACKUP_S3_REGION || "ap-south-1").trim(),
    backupS3Prefix: (process.env.BACKUP_S3_PREFIX || "ainewshub-backups").trim(),
    ttsProvider: (process.env.TTS_PROVIDER || "browser").trim().toLowerCase(),
    piperTtsUrl: (process.env.PIPER_TTS_URL || "").trim(),
    piperVoice: (process.env.PIPER_VOICE || "en_US-lessac-medium").trim(),
    sessionSecret: runtimeSessionSecret,
    frontendDir,
    execDir
  };
}
