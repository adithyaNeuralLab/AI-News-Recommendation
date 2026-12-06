import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  escapeRegExp,
  isValidEmail,
  isValidId,
  parsePositiveInt,
  sanitizeHttpUrl,
  stripMongoOperators
} from "../middleware/validate.js";
import { createApp } from "../app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");

test("validate helpers block dangerous URLs, ReDoS regexes, and Mongo operators", () => {
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeHttpUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(sanitizeHttpUrl("file:///C:/Windows/System32"), null);
  assert.equal(sanitizeHttpUrl("https://example.com/news"), "https://example.com/news");
  assert.equal(sanitizeHttpUrl("#"), "#");

  assert.equal(escapeRegExp("((((a+)+)+)+)$"), "\\(\\(\\(\\(a\\+\\)\\+\\)\\+\\)\\+\\)\\$");

  const sanitized = stripMongoOperators({
    title: "Safe",
    $where: "1==1",
    nested: { $ne: null, "a.b": "bad", ok: 42 }
  });
  assert.deepEqual(sanitized, { title: "Safe", nested: { ok: 42 } });

  assert.equal(isValidId("U101"), true);
  assert.equal(isValidId("bad id!"), false);
  assert.equal(isValidEmail("user@example.com"), true);
  assert.equal(isValidEmail("not-an-email"), false);
  assert.equal(parsePositiveInt("abc", 20, 1, 100), 20);
  assert.equal(parsePositiveInt("-5", 20, 1, 100), 20);
  assert.equal(parsePositiveInt("500", 20, 1, 100), 100);
});

test("frontend HTML and JS files contain zero inline event handlers or inline style attrs", () => {
  const filesToCheck = [
    path.join(frontendDir, "index.html"),
    path.join(frontendDir, "js/main.js"),
    path.join(frontendDir, "js/modals.js"),
    path.join(frontendDir, "js/assistant.js"),
    path.join(frontendDir, "js/authModal.js"),
    path.join(frontendDir, "js/renderers/newsRenderer.js"),
    path.join(frontendDir, "js/renderers/analyticsRenderer.js"),
    path.join(frontendDir, "js/renderers/ecosystemRenderer.js")
  ];

  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, "utf8");
    assert.equal(/\son(click|error|load|submit|change)=/i.test(content), false, `Found inline handler in ${filePath}`);
    assert.equal(/\sstyle="/i.test(content), false, `Found inline style attribute in ${filePath}`);
  }
});

test("all relative ES module imports in frontend/js resolve to existing files", () => {
  const jsRoot = path.join(frontendDir, "js");
  const collectJs = dir => {
    const results = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) results.push(...collectJs(full));
      else if (entry.name.endsWith(".js")) results.push(full);
    }
    return results;
  };

  for (const filePath of collectJs(jsRoot)) {
    const content = fs.readFileSync(filePath, "utf8");
    const matches = content.matchAll(/from\s+["'](\.[^"']+)["']/g);
    for (const match of matches) {
      const targetPath = path.resolve(path.dirname(filePath), match[1]);
      assert.ok(fs.existsSync(targetPath), `Broken import "${match[1]}" in ${filePath}`);
    }
  }
});

test("HTTP server sets strict security headers and blocks Fetch Metadata cross-site API writes", async () => {
  const app = createApp({ frontendDir, enableRateLimit: false });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(healthRes.headers.get("x-frame-options"), "DENY");
    assert.equal(healthRes.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(healthRes.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.ok(healthRes.headers.get("permissions-policy")?.includes("camera=()"));

    const csp = healthRes.headers.get("content-security-policy") || "";
    assert.ok(csp.includes("script-src 'self'"));
    assert.ok(csp.includes("object-src 'none'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));

    // Cross-site Fetch Metadata guard test
    const crossSiteRes = await fetch(`${baseUrl}/api/news`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Sec-Fetch-Site": "cross-site",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty"
      },
      body: JSON.stringify({ title: "Blocked", url: "https://example.com" })
    });
    assert.equal(crossSiteRes.status, 403);

    // Unsafe URL scheme rejected with 400
    const badUrlRes = await fetch(`${baseUrl}/api/news`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Malicious link test",
        description: "desc",
        url: "javascript:alert(1)"
      })
    });
    assert.equal(badUrlRes.status, 400);

    // Oversized JSON payload rejected with 413
    const hugeBody = JSON.stringify({ title: "A".repeat(200000) });
    const largeRes = await fetch(`${baseUrl}/api/news`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: hugeBody
    });
    assert.equal(largeRes.status, 413);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
