import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";

const QUERIES = [
  "rising fuel costs",
  "artificial intelligence",
  "bengaluru metro",
  "renewable energy solar",
  "cricket championship",
  "startup funding india"
];

export const options = {
  stages: [
    { duration: "15s", target: 20 },
    { duration: "45s", target: 50 },
    { duration: "15s", target: 0 }
  ],
  thresholds: {
    http_req_failed: ["rate<0.02"],
    http_req_duration: ["p(50)<150", "p(95)<450", "p(99)<900"]
  }
};

export default function () {
  const q = QUERIES[Math.floor(Math.random() * QUERIES.length)];

  const semRes = http.get(
    `${BASE_URL}/api/v1/news/semantic-search?q=${encodeURIComponent(q)}&limit=10`,
    { headers: { "Accept-Encoding": "gzip, br" } }
  );
  check(semRes, {
    "semantic search status 200": r => r.status === 200,
    "semantic returns results array": r => {
      try {
        return Array.isArray(r.json().results);
      } catch {
        return false;
      }
    }
  });

  const hybridRes = http.get(
    `${BASE_URL}/api/v1/news?keyword=${encodeURIComponent(q)}&sort=hybrid&limit=10`
  );
  check(hybridRes, {
    "hybrid search status 200": r => r.status === 200
  });

  sleep(0.6);
}
