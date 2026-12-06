import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { createApp } from "../app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_DB_URI = process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/news_recommendation_test_api";

let server;
let baseUrl;

test.before(async () => {
  await connectDB(TEST_DB_URI);
  await resetAndSeed();

  const app = createApp({ frontendDir, enableRateLimit: false });
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
  await disconnectDB();
});

test("GET / serves frontend HTML and /api/health reports OK", async () => {
  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes("AI NewsHub"));

  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.status, "OK");
  assert.equal(health.database, "connected");
});

test("User CRUD: list, create, and update user interests", async () => {
  const listRes = await fetch(`${baseUrl}/api/users`);
  assert.equal(listRes.status, 200);
  const users = await listRes.json();
  assert.ok(users.length >= 4);

  const createRes = await fetch(`${baseUrl}/api/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Meera",
      email: "meera@example.com",
      interests: ["Science", "AI"]
    })
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.name, "Meera");

  const patchRes = await fetch(`${baseUrl}/api/users/${created.userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ interests: ["Health", "Science"] })
  });
  assert.equal(patchRes.status, 200);
  const updated = await patchRes.json();
  assert.deepEqual(updated.interests, ["Health", "Science"]);
});

test("News CRUD + ReDoS-safe search + AI auto-categorization", async () => {
  const createRes = await fetch(`${baseUrl}/api/news`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "New Vaccine Research Shows Strong Immune Response",
      description: "Doctors and hospital teams celebrated the healthcare milestone.",
      source: "Medical Press",
      url: "https://example.com/vaccine"
    })
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.category, "Health");
  assert.ok(created.keywords.length > 0);

  const searchRes = await fetch(`${baseUrl}/api/news?keyword=Vaccine&category=Health`);
  assert.equal(searchRes.status, 200);
  const matches = await searchRes.json();
  assert.ok(matches.some(item => item.newsId === created.newsId));

  // ReDoS pattern should safely return empty list with 200
  const redosRes = await fetch(`${baseUrl}/api/news?keyword=${encodeURIComponent("((((a+)+)+)+)$")}`);
  assert.equal(redosRes.status, 200);

  const delRes = await fetch(`${baseUrl}/api/news/${created.newsId}`, { method: "DELETE" });
  assert.equal(delRes.status, 200);
});

test("Interactions toggle, recommendations explainability, and analytics aggregations", async () => {
  // Toggle bookmark on and off
  const addBm = await fetch(`${baseUrl}/api/interactions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: "U102", newsId: "N101", action: "bookmark", toggle: true })
  });
  assert.equal(addBm.status, 201);

  const removeBm = await fetch(`${baseUrl}/api/interactions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: "U102", newsId: "N101", action: "bookmark", toggle: true })
  });
  assert.equal(removeBm.status, 200);
  const rmJson = await removeBm.json();
  assert.equal(rmJson.active, false);

  const recRes = await fetch(`${baseUrl}/api/recommendations/U101?excludeRead=true`);
  assert.equal(recRes.status, 200);
  const recData = await recRes.json();
  assert.ok(recData.recommendations.length > 0);
  assert.ok(recData.recommendations[0].breakdown);
  assert.ok(Array.isArray(recData.recommendations[0].reasons));
  assert.equal(recData.recommendations.some(a => a.userState?.isRead), false);

  const [catRes, popRes, kwRes, userActRes] = await Promise.all([
    fetch(`${baseUrl}/api/analytics/categories`),
    fetch(`${baseUrl}/api/analytics/popular`),
    fetch(`${baseUrl}/api/analytics/keywords`),
    fetch(`${baseUrl}/api/analytics/user/U101`)
  ]);
  assert.equal(catRes.status, 200);
  assert.equal(popRes.status, 200);
  assert.equal(kwRes.status, 200);
  assert.equal(userActRes.status, 200);

  const popular = await popRes.json();
  assert.ok(popular[0].title);
});

test("Unknown API route returns JSON 404", async () => {
  const res = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.ok(body.message.includes("API route not found"));
});
