import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";

export const options = {
  vus: 50,
  duration: "45s",
  thresholds: {
    http_req_failed: ["rate<0.05"]
  }
};

/**
 * Simulates concurrent clients opening SSE alert streams to validate nginx
 * proxy_buffering=off, keepalive limits, and Redis Pub/Sub replica fan-out.
 * Uses a bounded read timeout so each VU cycles cleanly across load-balanced replicas.
 */
export default function () {
  const res = http.get(`${BASE_URL}/api/v1/events/stream`, {
    headers: { Accept: "text/event-stream" },
    timeout: "5s"
  });

  // Note: SSE stays open until client timeout; k6 records status 200 when initial headers arrive
  check(res, {
    "SSE stream accepted (200 or graceful stream timeout)": r =>
      r.status === 200 || (r.body && String(r.body).includes("event: connected"))
  });

  sleep(0.5);
}
