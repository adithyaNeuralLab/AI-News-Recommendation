import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";

export const options = {
  stages: [
    { duration: "20s", target: 25 },
    { duration: "60s", target: 75 },
    { duration: "20s", target: 0 }
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(50)<80", "p(95)<250", "p(99)<500"]
  }
};

export default function () {
  // 1. Keyset cursor-paginated feed page 1
  const page1 = http.get(`${BASE_URL}/api/v1/news?paginated=true&limit=15`, {
    headers: { "Accept-Encoding": "gzip, br" }
  });
  check(page1, {
    "feed page 1 status 200": r => r.status === 200,
    "feed has ETag": r => Boolean(r.headers.ETag || r.headers.etag)
  });

  // 2. Conditional GET (If-None-Match -> 304 Not Modified)
  const etag = page1.headers.ETag || page1.headers.etag;
  if (etag) {
    const cond = http.get(`${BASE_URL}/api/v1/news?paginated=true&limit=15`, {
      headers: { "If-None-Match": etag }
    });
    check(cond, { "conditional GET returns 304 or 200": r => r.status === 304 || r.status === 200 });
  }

  // 3. Cursor page 2 if available
  try {
    const body = page1.json();
    if (body && body.nextCursor) {
      const page2 = http.get(
        `${BASE_URL}/api/v1/news?cursor=${encodeURIComponent(body.nextCursor)}&limit=15`
      );
      check(page2, { "feed page 2 status 200": r => r.status === 200 });
    }
  } catch {
    // Ignore parse error on non-JSON failure
  }

  // 4. Cached trending snapshot
  const trending = http.get(`${BASE_URL}/api/v1/trending?window=24h`);
  check(trending, { "trending status 200": r => r.status === 200 });

  sleep(0.5);
}
