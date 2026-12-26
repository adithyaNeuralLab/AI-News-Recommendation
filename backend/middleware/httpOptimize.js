import crypto from "crypto";
import zlib from "zlib";

const HASHED_ASSET_RX = /\.[a-f0-9]{8,}\.(?:css|js|mjs|svg|png|jpg|jpeg|webp|ico|woff2?)$/i;

/**
 * Compute a weak ETag suitable for conditional GET (If-None-Match -> 304 Not Modified).
 */
export function computeWeakEtag(buffer) {
  const hash = crypto.createHash("sha1").update(buffer).digest("base64url").slice(0, 16);
  return `W/"${buffer.length.toString(16)}-${hash}"`;
}

/**
 * Select best supported compression algorithm from Accept-Encoding header.
 */
export function negotiateEncoding(acceptEncoding = "") {
  const header = String(acceptEncoding || "").toLowerCase();
  if (header.includes("br")) return "br";
  if (header.includes("gzip")) return "gzip";
  return "identity";
}

/**
 * Zero-dependency HTTP response optimizer using Node native zlib (Brotli / Gzip)
 * plus ETag & Last-Modified conditional GET handling (304 Not Modified) for JSON APIs.
 * Automatically bypasses SSE (`text/event-stream`) and already-encoded payloads.
 */
export function createHttpOptimizeMiddleware({
  enableCompression = process.env.ENABLE_COMPRESSION !== "false",
  thresholdBytes = 1024
} = {}) {
  return function httpOptimizeMiddleware(req, res, next) {
    // Skip Server-Sent Events streams completely
    if (req.path.includes("/events/stream") || req.path.includes("/chat/stream")) {
      return next();
    }

    const origJson = res.json.bind(res);
    res.json = function optimizedJson(body) {
      const jsonString = JSON.stringify(body);
      const rawBuf = Buffer.from(jsonString, "utf8");

      // Conditional GET support via weak ETag + Last-Modified
      if (req.method === "GET" && res.statusCode >= 200 && res.statusCode < 300) {
        const etag = computeWeakEtag(rawBuf);
        res.setHeader("ETag", etag);
        if (!res.getHeader("Last-Modified")) {
          res.setHeader("Last-Modified", new Date().toUTCString());
        }
        if (!res.getHeader("Cache-Control")) {
          res.setHeader("Cache-Control", "private, max-age=0, must-revalidate");
        }

        const ifNoneMatch = String(req.headers["if-none-match"] || "").trim();
        if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === "*")) {
          return res.status(304).end();
        }
      }

      if (
        enableCompression &&
        rawBuf.length >= thresholdBytes &&
        !res.getHeader("Content-Encoding")
      ) {
        const enc = negotiateEncoding(req.headers["accept-encoding"]);
        if (enc === "br" || enc === "gzip") {
          const compressed =
            enc === "br"
              ? zlib.brotliCompressSync(rawBuf, {
                  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 }
                })
              : zlib.gzipSync(rawBuf, { level: 6 });

          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Content-Encoding", enc);
          res.setHeader("Vary", "Accept-Encoding");
          res.setHeader("Content-Length", String(compressed.length));
          return res.end(compressed);
        }
      }

      return origJson(body);
    };

    return next();
  };
}

/**
 * Express static `setHeaders` callback applying immutable 1-year caching to content-hashed
 * assets, revalidated caching to regular assets, and `no-cache` to HTML entry points.
 */
export function setStaticCacheHeaders(res, filePath = "") {
  const normalized = String(filePath || "").replaceAll("\\", "/");
  if (HASHED_ASSET_RX.test(normalized)) {
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return;
  }
  if (/\.html$/i.test(normalized) || normalized.endsWith("/sw.js")) {
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    return;
  }
  res.setHeader("Cache-Control", "public, max-age=3600, must-revalidate");
}
