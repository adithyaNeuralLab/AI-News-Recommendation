import express from "express";
import path from "path";
import mongoose from "mongoose";

import {
  createCorsMiddleware,
  createRateLimiters,
  createSecurityHeadersMiddleware,
  fetchMetadataGuard
} from "./middleware/security.js";
import { sanitizeRequestMiddleware } from "./middleware/validate.js";
import { apiNotFoundHandler, errorHandler } from "./middleware/errorHandler.js";

import userRoutes from "./routes/userRoutes.js";
import newsRoutes from "./routes/newsRoutes.js";
import interactionRoutes from "./routes/interactionRoutes.js";
import recommendationRoutes from "./routes/recommendationRoutes.js";
import analyticsRoutes from "./routes/analyticsRoutes.js";

/**
 * Create and configure the Express application without starting network listeners.
 */
export function createApp({ frontendDir, clientUrl, port = 5000, enableRateLimit = true } = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.use(createSecurityHeadersMiddleware());
  app.use(createCorsMiddleware(clientUrl, port));
  app.use(express.json({ limit: "100kb" }));
  app.use(sanitizeRequestMiddleware);
  app.use("/api", fetchMetadataGuard);

  if (enableRateLimit) {
    const { apiLimiter, writeLimiter } = createRateLimiters();
    app.use("/api", apiLimiter);
    app.use("/api/news/fetch/live", writeLimiter);
    app.use("/api/users", writeLimiter);
  }

  app.get("/api/health", (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    res.json({
      status: dbReady ? "OK" : "DEGRADED",
      database: dbReady ? "connected" : "disconnected",
      message: "AI NewsHub API is running"
    });
  });

  app.use("/api/users", userRoutes);
  app.use("/api/news", newsRoutes);
  app.use("/api/interactions", interactionRoutes);
  app.use("/api/recommendations", recommendationRoutes);
  app.use("/api/analytics", analyticsRoutes);

  app.use("/api", apiNotFoundHandler);

  if (frontendDir) {
    const staticMaxAge = process.env.NODE_ENV === "production" ? "1h" : 0;
    app.use(express.static(frontendDir, { etag: true, maxAge: staticMaxAge }));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(frontendDir, "index.html"));
    });
  }

  app.use(errorHandler);
  return app;
}
