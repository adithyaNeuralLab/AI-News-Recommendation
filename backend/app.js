import express from "express";
import path from "path";
import mongoose from "mongoose";

import {
  createCorsMiddleware,
  createRateLimiters,
  createSecurityHeadersMiddleware,
  csrfDoubleSubmitGuard,
  fetchMetadataGuard
} from "./middleware/security.js";
import { attachAuthContext } from "./middleware/auth.js";
import { sanitizeRequestMiddleware } from "./middleware/validate.js";
import {
  createHttpOptimizeMiddleware,
  setStaticCacheHeaders
} from "./middleware/httpOptimize.js";
import { apiNotFoundHandler, errorHandler } from "./middleware/errorHandler.js";
import { requestLoggerMiddleware } from "./utils/logger.js";
import { metrics } from "./utils/metrics.js";
import { getEventBusStatus, registerSseClient } from "./services/eventBus.js";
import { cacheService } from "./services/cacheService.js";

import userRoutes from "./routes/userRoutes.js";
import newsRoutes from "./routes/newsRoutes.js";
import interactionRoutes from "./routes/interactionRoutes.js";
import recommendationRoutes from "./routes/recommendationRoutes.js";
import analyticsRoutes from "./routes/analyticsRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import assistantRoutes from "./routes/assistantRoutes.js";
import socialRoutes from "./routes/socialRoutes.js";
import publisherRoutes from "./routes/publisherRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import syncRoutes from "./routes/syncRoutes.js";
import intelligenceRoutes from "./routes/intelligenceRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import readingRoutes from "./routes/readingRoutes.js";
import flagRoutes from "./routes/flagRoutes.js";

function mountApiRouters(app, prefix) {
  app.use(`${prefix}/auth`, authRoutes);
  app.use(`${prefix}/users`, userRoutes);
  app.use(`${prefix}/news`, newsRoutes);
  app.use(`${prefix}/interactions`, interactionRoutes);
  app.use(`${prefix}/recommendations`, recommendationRoutes);
  app.use(`${prefix}/analytics`, analyticsRoutes);
  app.use(`${prefix}/assistant`, assistantRoutes);
  app.use(`${prefix}/social`, socialRoutes);
  app.use(`${prefix}/publishers`, publisherRoutes);
  app.use(`${prefix}/admin`, adminRoutes);
  app.use(`${prefix}/flags`, flagRoutes);
  app.use(`${prefix}`, intelligenceRoutes);
  app.use(`${prefix}`, notificationRoutes);
  app.use(`${prefix}`, readingRoutes);
  app.use(`${prefix}`, syncRoutes);
}

/**
 * Create and configure the Express application without starting network listeners.
 */
export function createApp({ frontendDir, clientUrl, port = 5000, enableRateLimit = true } = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.use(createSecurityHeadersMiddleware());
  app.use(createCorsMiddleware(clientUrl, port));
  app.use(express.json({ limit: "150kb" }));
  app.use(sanitizeRequestMiddleware);
  app.use(createHttpOptimizeMiddleware());
  app.use(requestLoggerMiddleware(metrics));
  app.use("/api", fetchMetadataGuard);
  app.use("/api", attachAuthContext);
  app.use("/api", csrfDoubleSubmitGuard);

  if (enableRateLimit) {
    const { apiLimiter, writeLimiter } = createRateLimiters();
    app.use("/api", apiLimiter);
    app.use("/api/news/fetch/live", writeLimiter);
    app.use("/api/v1/news/fetch/live", writeLimiter);
    app.use("/api/auth", writeLimiter);
    app.use("/api/v1/auth", writeLimiter);
  }

  const healthHandler = (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    res.json({
      status: dbReady ? "OK" : "DEGRADED",
      version: "3.12.0",
      database: dbReady ? "connected" : "disconnected",
      cache: cacheService.getStats().driver,
      eventBus: getEventBusStatus().mode,
      message: "AI NewsHub v3 Ecosystem API is running"
    });
  };

  app.get("/api/health", healthHandler);
  app.get("/api/v1/health", healthHandler);

  app.get("/api/monitoring/metrics", (_req, res) => res.json(metrics.snapshot()));
  app.get("/api/v1/monitoring/metrics", (_req, res) => res.json(metrics.snapshot()));

  app.get("/api/events/stream", registerSseClient);
  app.get("/api/v1/events/stream", registerSseClient);

  mountApiRouters(app, "/api/v1");
  mountApiRouters(app, "/api");

  app.use("/api", apiNotFoundHandler);

  if (frontendDir) {
    app.use(
      express.static(frontendDir, {
        etag: true,
        lastModified: true,
        setHeaders: setStaticCacheHeaders
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
      res.sendFile(path.join(frontendDir, "index.html"));
    });
  }

  app.use(errorHandler);
  return app;
}
