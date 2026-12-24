import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import { createApp } from "../app.js";
import { connectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import {
  buildOtpAuthUri,
  buildQrSvgDataUrl,
  consumeBackupCode,
  generateBackupCodes,
  generateTotpCode,
  generateTotpSecret,
  isTotpMandatoryForUser,
  verifyTotpCode
} from "../services/totpService.js";
import {
  computeNextFailureState,
  computeProgressiveDelayMs,
  evaluateLockoutState
} from "../services/lockoutService.js";
import { exportAuditLogsCsv } from "../services/auditService.js";
import { resetApiKeyRateLimits } from "../services/apiKeyService.js";
import {
  createOAuthState,
  findOrLinkOAuthUser,
  resetOAuthService,
  setOAuthFetchImpl
} from "../services/oauthService.js";
import { getOutboxLog, resetMailService } from "../services/mailService.js";
import User from "../models/User.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const testMongoUri =
  process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/news_recommendation_test_auth_hardening";

function extractCookieJar(res) {
  const raw = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : [res.headers.get("set-cookie") || ""];
  const pairs = raw
    .filter(Boolean)
    .map(c => c.split(";")[0].trim())
    .filter(Boolean);
  return pairs.join("; ");
}

// ============================================================================
// Pure Unit Tests (run without MongoDB)
// ============================================================================

test("TOTP window handling accepts delta -1, 0, +1 and rejects delta -2, +2, and invalid codes", () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 26, "Base32 TOTP secret should have >= 128 bits entropy");

  const nowMs = 1_750_000_000_000;
  const codeNow = generateTotpCode(secret, { timestampMs: nowMs });
  const codePrev = generateTotpCode(secret, { timestampMs: nowMs - 30_000 });
  const codeNext = generateTotpCode(secret, { timestampMs: nowMs + 30_000 });
  const codeTooOld = generateTotpCode(secret, { timestampMs: nowMs - 60_000 });
  const codeTooNew = generateTotpCode(secret, { timestampMs: nowMs + 60_000 });

  assert.match(codeNow, /^\d{6}$/);
  assert.deepEqual(verifyTotpCode(secret, codeNow, { timestampMs: nowMs, window: 1 }), { valid: true, delta: 0 });
  assert.deepEqual(verifyTotpCode(secret, codePrev, { timestampMs: nowMs, window: 1 }), { valid: true, delta: -1 });
  assert.deepEqual(verifyTotpCode(secret, codeNext, { timestampMs: nowMs, window: 1 }), { valid: true, delta: 1 });

  assert.equal(verifyTotpCode(secret, codeTooOld, { timestampMs: nowMs, window: 1 }).valid, false);
  assert.equal(verifyTotpCode(secret, codeTooNew, { timestampMs: nowMs, window: 1 }).valid, false);
  assert.equal(verifyTotpCode(secret, "000000", { timestampMs: nowMs, window: 0 }).valid, codeNow === "000000");
  assert.equal(verifyTotpCode(secret, "not-a-code", { timestampMs: nowMs }).valid, false);

  const uri = buildOtpAuthUri({ secret, email: "sec@example.com" });
  assert.ok(uri.startsWith("otpauth://totp/"));
  const qr = buildQrSvgDataUrl(uri);
  assert.ok(qr.startsWith("data:image/svg+xml;base64,"));

  const prevMandatory = process.env.REQUIRE_ADMIN_2FA;
  process.env.REQUIRE_ADMIN_2FA = "true";
  assert.equal(isTotpMandatoryForUser({ role: "admin", twoFactor: { enabled: false } }), true);
  assert.equal(isTotpMandatoryForUser({ role: "reader", twoFactor: { enabled: false } }), false);
  if (prevMandatory === undefined) delete process.env.REQUIRE_ADMIN_2FA;
  else process.env.REQUIRE_ADMIN_2FA = prevMandatory;
});

test("backup codes are hashed at rest and strictly single-use", () => {
  const { plainCodes, hashedCodes } = generateBackupCodes(8);
  assert.equal(plainCodes.length, 8);
  assert.equal(hashedCodes.length, 8);
  assert.equal(new Set(plainCodes).size, 8);

  // Plaintext code must never appear in stored hash
  assert.notEqual(hashedCodes[0].hash, plainCodes[0]);
  assert.equal(hashedCodes[0].usedAt, null);

  // First use succeeds (even with lowercase / no hyphen)
  const firstUse = consumeBackupCode(hashedCodes, plainCodes[0].toLowerCase().replace("-", ""));
  assert.equal(firstUse.valid, true);
  assert.equal(firstUse.remaining, 7);
  assert.ok(hashedCodes[0].usedAt instanceof Date);

  // Second use of the exact same backup code MUST fail
  const secondUse = consumeBackupCode(hashedCodes, plainCodes[0]);
  assert.equal(secondUse.valid, false);
  assert.equal(secondUse.remaining, 7);

  // Another unused code still works once
  const anotherUse = consumeBackupCode(hashedCodes, plainCodes[3]);
  assert.equal(anotherUse.valid, true);
  assert.equal(anotherUse.remaining, 6);
});

test("account lockout timing and progressive delay escalate and expire cleanly", () => {
  assert.equal(computeProgressiveDelayMs(0), 0);
  assert.equal(computeProgressiveDelayMs(1), 0);
  assert.equal(computeProgressiveDelayMs(2), 500);
  assert.equal(computeProgressiveDelayMs(3), 1500);
  assert.equal(computeProgressiveDelayMs(4), 3000);
  assert.equal(computeProgressiveDelayMs(5), 5000);

  const t0 = 1_750_000_000_000;
  let sec = { failedLoginAttempts: 0, lockoutUntil: null };
  for (let i = 1; i <= 4; i++) {
    const next = computeNextFailureState(sec, t0, { maxAttempts: 5, lockoutMinutes: 15 });
    assert.equal(next.locked, false);
    assert.equal(next.failedLoginAttempts, i);
    sec = next;
  }

  // 5th failure triggers 15-minute lockout
  const fifth = computeNextFailureState(sec, t0, { maxAttempts: 5, lockoutMinutes: 15 });
  assert.equal(fifth.locked, true);
  assert.equal(fifth.failedLoginAttempts, 5);
  assert.equal(fifth.lockoutUntil.getTime(), t0 + 15 * 60 * 1000);

  // During lockout window -> locked
  const midWindow = evaluateLockoutState(fifth, t0 + 5 * 60 * 1000);
  assert.equal(midWindow.locked, true);
  assert.equal(midWindow.remainingSeconds, 10 * 60);

  // After lockout expiry -> unlocked, next failure resets counter to 1
  const afterExpiry = evaluateLockoutState(fifth, t0 + 15 * 60 * 1000 + 1000);
  assert.equal(afterExpiry.locked, false);
  assert.equal(afterExpiry.remainingSeconds, 0);

  const postExpiryFail = computeNextFailureState(fifth, t0 + 16 * 60 * 1000, { maxAttempts: 5, lockoutMinutes: 15 });
  assert.equal(postExpiryFail.failedLoginAttempts, 1);
  assert.equal(postExpiryFail.locked, false);
});

test("audit log CSV export neutralizes spreadsheet formula injection", () => {
  const csv = exportAuditLogsCsv([
    {
      auditId: "AUD1",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      action: "role_change",
      status: "success",
      actorUserId: "U101",
      actorName: "=HYPERLINK(\"http://evil.test\")",
      actorRole: "admin",
      targetType: "user",
      targetId: "U102",
      ip: "127.0.0.1",
      userAgent: "TestAgent",
      diff: { from: "reader", to: "editor" }
    }
  ]);
  const lines = csv.split("\n");
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes("auditId,createdAt,action,status"));
  assert.ok(lines[1].includes("\"'=HYPERLINK"));
});

// ============================================================================
// HTTP + MongoDB Integration Tests
// ============================================================================

test("Auth Hardening integration: TOTP 2FA, backup codes, lockout, suspicious login, CSRF, API keys, OAuth & audit logs", async t => {
  process.env.NODE_ENV = "test";
  await connectDB(testMongoUri);
  await resetAndSeed();
  resetMailService();
  resetApiKeyRateLimits();
  resetOAuthService();

  const app = createApp({ frontendDir, enableRateLimit: false });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    resetOAuthService();
    resetApiKeyRateLimits();
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  // 1. Register user -> receive session cookie + CSRF token
  const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 Chrome/125 InitialDevice"
    },
    body: JSON.stringify({
      name: "Hardened Reader",
      email: "hardened@ainewshub.test",
      password: "UltraStrongPassword!99"
    })
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  const cookieJar = extractCookieJar(regRes);
  assert.ok(regBody.csrfToken, "Register should issue a double-submit CSRF token");
  assert.ok(cookieJar.includes("ainewshub_session="));
  assert.ok(cookieJar.includes("ainewshub_csrf="));

  // 2. CSRF rejection: cookie-authenticated write WITHOUT X-CSRF-Token returns 403
  const missingCsrfRes = await fetch(`${baseUrl}/api/v1/news`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieJar
    },
    body: JSON.stringify({
      title: "Blocked without CSRF header",
      description: "Should be rejected by double-submit CSRF guard",
      url: "https://example.com/csrf-test"
    })
  });
  assert.equal(missingCsrfRes.status, 403);

  // Mismatched X-CSRF-Token also returns 403
  const badCsrfRes = await fetch(`${baseUrl}/api/v1/news`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieJar,
      "X-CSRF-Token": "wrong-csrf-token-value"
    },
    body: JSON.stringify({
      title: "Blocked with wrong CSRF header",
      description: "Should fail timingSafeEqual check",
      url: "https://example.com/csrf-bad"
    })
  });
  assert.equal(badCsrfRes.status, 403);

  // Valid double-submit CSRF token succeeds (201)
  const okCsrfRes = await fetch(`${baseUrl}/api/v1/news`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieJar,
      "X-CSRF-Token": regBody.csrfToken
    },
    body: JSON.stringify({
      title: "Allowed with valid CSRF double-submit token",
      description: "Verified double-submit CSRF flow",
      url: "https://example.com/csrf-ok"
    })
  });
  assert.equal(okCsrfRes.status, 201);

  // 3. TOTP 2FA setup -> verify -> enforce on login -> single-use backup code
  const setupRes = await fetch(`${baseUrl}/api/v1/auth/2fa/setup`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieJar,
      "X-CSRF-Token": regBody.csrfToken
    },
    body: JSON.stringify({ userId: regBody.user.userId })
  });
  assert.equal(setupRes.status, 200);
  const setupBody = await setupRes.json();
  assert.ok(setupBody.secret);
  assert.ok(setupBody.qrSvgDataUrl.startsWith("data:image/svg+xml;base64,"));

  const validTotp = generateTotpCode(setupBody.secret);
  const verifyRes = await fetch(`${baseUrl}/api/v1/auth/2fa/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieJar,
      "X-CSRF-Token": regBody.csrfToken
    },
    body: JSON.stringify({ userId: regBody.user.userId, code: validTotp })
  });
  assert.equal(verifyRes.status, 200);
  const verifyBody = await verifyRes.json();
  assert.equal(verifyBody.enabled, true);
  assert.equal(verifyBody.backupCodes.length, 8);

  // Login without 2FA code prompts for 2FA
  const loginNo2fa = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "hardened@ainewshub.test", password: "UltraStrongPassword!99" })
  });
  assert.equal(loginNo2fa.status, 200);
  const no2faBody = await loginNo2fa.json();
  assert.equal(no2faBody.requiresTwoFactor, true);

  // Login with valid TOTP from a NEW device/IP triggers suspicious-login email alert
  resetMailService();
  const loginWithTotp = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Firefox/130 BrandNewLaptop",
      "X-Forwarded-For": "203.0.113.55"
    },
    body: JSON.stringify({
      email: "hardened@ainewshub.test",
      password: "UltraStrongPassword!99",
      totpCode: generateTotpCode(setupBody.secret)
    })
  });
  assert.equal(loginWithTotp.status, 200);
  const totpLoginBody = await loginWithTotp.json();
  assert.equal(totpLoginBody.suspiciousDeviceDetected, true);
  assert.ok(
    getOutboxLog().some(m => m.to === "hardened@ainewshub.test" && /New Device/i.test(m.subject)),
    "Suspicious new-device login should trigger an email alert"
  );

  // Trusted devices list includes the new device and can revoke it
  const devicesRes = await fetch(`${baseUrl}/api/v1/auth/devices?userId=${regBody.user.userId}`, {
    headers: { Cookie: cookieJar }
  });
  assert.equal(devicesRes.status, 200);
  const devices = await devicesRes.json();
  assert.ok(devices.length >= 2);
  const revokeDevRes = await fetch(
    `${baseUrl}/api/v1/auth/devices/${encodeURIComponent(devices[0].deviceHash)}?userId=${regBody.user.userId}`,
    {
      method: "DELETE",
      headers: { Cookie: cookieJar, "X-CSRF-Token": regBody.csrfToken }
    }
  );
  assert.equal(revokeDevRes.status, 200);

  // Login with backup code #0 works ONCE, fails on reuse
  const firstBackupLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "hardened@ainewshub.test",
      password: "UltraStrongPassword!99",
      backupCode: verifyBody.backupCodes[0]
    })
  });
  assert.equal(firstBackupLogin.status, 200);

  const reusedBackupLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "hardened@ainewshub.test",
      password: "UltraStrongPassword!99",
      backupCode: verifyBody.backupCodes[0]
    })
  });
  assert.equal(reusedBackupLogin.status, 401);

  // 4. Personal API Keys: read-only scope blocks writes (403); write scope enforces per-key rate limit (429) & revoke (401)
  const readKeyRes = await fetch(`${baseUrl}/api/v1/auth/api-keys`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieJar,
      "X-CSRF-Token": regBody.csrfToken
    },
    body: JSON.stringify({
      userId: regBody.user.userId,
      name: "Read Only Feed Key",
      scopes: ["read"],
      rateLimitPerMinute: 30
    })
  });
  assert.equal(readKeyRes.status, 201);
  const readKeyBody = await readKeyRes.json();
  assert.ok(readKeyBody.apiKey.startsWith("anh_live_"));

  // Read request with read-only API key succeeds
  const apiKeyReadOk = await fetch(`${baseUrl}/api/v1/news?limit=3`, {
    headers: { "X-API-Key": readKeyBody.apiKey }
  });
  assert.equal(apiKeyReadOk.status, 200);

  // Write request with read-only API key MUST be rejected with 403
  const apiKeyWriteBlocked = await fetch(`${baseUrl}/api/v1/news`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": readKeyBody.apiKey
    },
    body: JSON.stringify({
      title: "Should be blocked by read-only scope",
      description: "Read-only API key cannot POST",
      url: "https://example.com/read-only-block"
    })
  });
  assert.equal(apiKeyWriteBlocked.status, 403);

  // Create write-scoped key with tight per-key limit (5/min)
  const writeKeyRes = await fetch(`${baseUrl}/api/v1/auth/api-keys`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieJar,
      "X-CSRF-Token": regBody.csrfToken
    },
    body: JSON.stringify({
      userId: regBody.user.userId,
      name: "Scoped Publisher Key",
      scopes: ["read", "write"],
      rateLimitPerMinute: 5
    })
  });
  assert.equal(writeKeyRes.status, 201);
  const writeKeyBody = await writeKeyRes.json();

  // Write request with write-scoped API key succeeds (and needs no CSRF cookie)
  const apiKeyWriteOk = await fetch(`${baseUrl}/api/v1/news`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${writeKeyBody.apiKey}`
    },
    body: JSON.stringify({
      title: "Published via Scoped Personal API Key",
      description: "Write scope works and tracks lastUsedAt",
      url: "https://example.com/api-key-ok"
    })
  });
  assert.equal(apiKeyWriteOk.status, 201);

  // Hit per-key rate limit (4 more calls reach 5, 6th call -> 429)
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${baseUrl}/api/v1/news?limit=1`, {
      headers: { "X-API-Key": writeKeyBody.apiKey }
    });
    assert.equal(r.status, 200);
  }
  const rateLimitedRes = await fetch(`${baseUrl}/api/v1/news?limit=1`, {
    headers: { "X-API-Key": writeKeyBody.apiKey }
  });
  assert.equal(rateLimitedRes.status, 429);

  // Revoking key immediately rejects future requests with 401
  const revokeKeyRes = await fetch(
    `${baseUrl}/api/v1/auth/api-keys/${encodeURIComponent(readKeyBody.keyId)}?userId=${regBody.user.userId}`,
    {
      method: "DELETE",
      headers: { Cookie: cookieJar, "X-CSRF-Token": regBody.csrfToken }
    }
  );
  assert.equal(revokeKeyRes.status, 200);

  const revokedKeyAttempt = await fetch(`${baseUrl}/api/v1/news?limit=1`, {
    headers: { "X-API-Key": readKeyBody.apiKey }
  });
  assert.equal(revokedKeyAttempt.status, 401);

  // 5. Account lockout after 5 wrong passwords -> 423 Locked
  const lockReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Lockout Test User",
      email: "lockout@ainewshub.test",
      password: "CorrectPassword!123"
    })
  });
  assert.equal(lockReg.status, 201);

  for (let attempt = 1; attempt <= 4; attempt++) {
    const failRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "lockout@ainewshub.test", password: "WrongPassword!000" })
    });
    assert.equal(failRes.status, 401);
  }
  const fifthFail = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "lockout@ainewshub.test", password: "WrongPassword!000" })
  });
  assert.equal(fifthFail.status, 423);

  // Even correct password is blocked while locked
  const lockedCorrect = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "lockout@ainewshub.test", password: "CorrectPassword!123" })
  });
  assert.equal(lockedCorrect.status, 423);

  // 6. OAuth verified-email linking (mocked Google callback)
  process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
  setOAuthFetchImpl(async url => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return { ok: true, status: 200, json: async () => ({ access_token: "mock-google-token" }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        sub: "google-sub-999",
        email: "hardened@ainewshub.test",
        email_verified: true,
        name: "Hardened Reader"
      })
    };
  });

  const validState = createOAuthState("google");
  const oauthCbRes = await fetch(
    `${baseUrl}/api/v1/auth/oauth/google/callback?code=mock-code&state=${encodeURIComponent(validState)}`
  );
  assert.equal(oauthCbRes.status, 200);
  const oauthBody = await oauthCbRes.json();
  assert.equal(oauthBody.linked, true);
  assert.equal(oauthBody.user.userId, regBody.user.userId);

  // Unverified OAuth email must NOT hijack an existing account
  const linkedDoc = await User.findOne({ email: "hardened@ainewshub.test" }).lean();
  assert.ok(linkedDoc.oauthAccounts.some(a => a.provider === "google" && a.providerId === "google-sub-999"));
  await assert.rejects(
    () =>
      findOrLinkOAuthUser({
        provider: "github",
        providerId: "gh-unverified-1",
        email: "hardened@ainewshub.test",
        emailVerified: false,
        name: "Spoofed"
      }),
    err => Boolean(err)
  );
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;

  // 7. Admin Audit Log query + CSV export
  const roleRes = await fetch(`${baseUrl}/api/v1/admin/users/U102/role?actorUserId=U101`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: "editor" })
  });
  assert.equal(roleRes.status, 200);

  const auditRes = await fetch(`${baseUrl}/api/v1/admin/audit-logs?actorUserId=U101&action=role_change`);
  assert.equal(auditRes.status, 200);
  const auditBody = await auditRes.json();
  assert.ok(auditBody.logs.length >= 1);
  assert.equal(auditBody.logs[0].action, "role_change");
  assert.equal(auditBody.logs[0].diff.to, "editor");

  const csvRes = await fetch(`${baseUrl}/api/v1/admin/audit-logs/export?actorUserId=U101`);
  assert.equal(csvRes.status, 200);
  assert.ok((csvRes.headers.get("content-type") || "").includes("text/csv"));
  const csvText = await csvRes.text();
  assert.ok(csvText.includes("role_change"));
  assert.ok(csvText.includes("api_key_created"));
});
