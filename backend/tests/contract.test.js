import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import { createApp } from "../app.js";
import { connectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { buildOpenApiSpec } from "../services/openapiService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const testMongoUri =
  process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/news_recommendation_test_contract";

function assertMatchesSchemaType(value, expectedType, label) {
  const types = Array.isArray(expectedType) ? expectedType : [expectedType];
  const ok = types.some(t => {
    if (t === "null") return value === null;
    if (t === "array") return Array.isArray(value);
    if (t === "integer") return Number.isInteger(value);
    if (t === "number") return typeof value === "number" && Number.isFinite(value);
    if (t === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
    return typeof value === t;
  });
  assert.ok(ok, `Contract mismatch on ${label}: expected ${types.join("|")}, got ${typeof value}`);
}

test("OpenAPI 3.1 contract tests verify live API responses match documented schemas", async t => {
  process.env.NODE_ENV = "test";
  await connectDB(testMongoUri);
  await resetAndSeed();

  const app = createApp({ frontendDir, enableRateLimit: false });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const spec = buildOpenApiSpec({ baseUrl });
  assert.equal(spec.openapi, "3.1.0");

  // 1. /api/docs/openapi.json matches generator
  const liveSpec = await (await fetch(`${baseUrl}/api/docs/openapi.json`)).json();
  assert.equal(liveSpec.openapi, spec.openapi);
  assert.deepEqual(Object.keys(liveSpec.paths).sort(), Object.keys(spec.paths).sort());

  // 2. /api/v1/health documented and returns 200
  assert.ok(spec.paths["/api/v1/health"]?.get?.responses?.["200"]);
  const healthRes = await fetch(`${baseUrl}/api/v1/health`);
  assert.equal(healthRes.status, 200);
  const healthBody = await healthRes.json();
  assert.equal(healthBody.status, "OK");

  // 3. /api/v1/news?paginated=true matches CursorPage + NewsArticle schema
  const cursorSchema = spec.components.schemas.CursorPage;
  const newsSchema = spec.components.schemas.NewsArticle;
  const pageRes = await fetch(`${baseUrl}/api/v1/news?paginated=true&limit=5`);
  assert.equal(pageRes.status, 200);
  const pageBody = await pageRes.json();

  for (const [prop, def] of Object.entries(cursorSchema.properties)) {
    assert.ok(prop in pageBody, `CursorPage missing required contract property '${prop}'`);
    if (def.type) assertMatchesSchemaType(pageBody[prop], def.type, `CursorPage.${prop}`);
  }
  assert.ok(pageBody.items.length > 0);
  const sampleArticle = pageBody.items[0];
  for (const field of ["newsId", "title", "category", "language", "source"]) {
    assertMatchesSchemaType(sampleArticle[field], newsSchema.properties[field].type, `NewsArticle.${field}`);
  }

  // 4. /api/v1/developer/usage matches ApiUsageSummary schema
  const usageSchema = spec.components.schemas.ApiUsageSummary;
  const usageRes = await fetch(`${baseUrl}/api/v1/developer/usage?userId=U101`);
  assert.equal(usageRes.status, 200);
  const usageBody = await usageRes.json();
  for (const [prop, def] of Object.entries(usageSchema.properties)) {
    assert.ok(prop in usageBody, `ApiUsageSummary missing property '${prop}'`);
    if (def.type) assertMatchesSchemaType(usageBody[prop], def.type, `ApiUsageSummary.${prop}`);
  }

  // 5. /api/v1/trending, /api/v1/flags/evaluate, /api/v1/sync/tombstones, /api/v1/feeds/latest.json
  for (const [specPath, reqUrl] of [
    ["/api/v1/trending", "/api/v1/trending?window=24h"],
    ["/api/v1/flags/evaluate", "/api/v1/flags/evaluate?userId=U101"],
    ["/api/v1/sync/tombstones", "/api/v1/sync/tombstones"],
    ["/api/v1/feeds/latest.{format}", "/api/v1/feeds/latest.json"]
  ]) {
    assert.ok(spec.paths[specPath]?.get, `Path '${specPath}' must be declared in OpenAPI spec`);
    const r = await fetch(`${baseUrl}${reqUrl}`);
    assert.equal(r.status, 200, `Contract GET ${reqUrl} must return 200`);
  }
});
