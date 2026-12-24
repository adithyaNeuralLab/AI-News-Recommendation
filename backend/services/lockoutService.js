import crypto from "crypto";
import { renderEmailTemplate } from "../templates/index.js";
import { sendMail } from "./mailService.js";

export function getLockoutPolicy() {
  return {
    maxAttempts: Math.max(3, Number.parseInt(process.env.AUTH_MAX_FAILED_ATTEMPTS || "5", 10) || 5),
    lockoutMinutes: Math.max(1, Number.parseInt(process.env.AUTH_LOCKOUT_MINUTES || "15", 10) || 15)
  };
}

/**
 * Progressive delay (in ms) after consecutive failed logins:
 *   0-1 failures -> 0ms
 *   2 failures   -> 500ms
 *   3 failures   -> 1500ms
 *   4 failures   -> 3000ms
 *   5+ failures  -> 5000ms (capped)
 */
export function computeProgressiveDelayMs(failedAttempts = 0) {
  const n = Math.max(0, Number(failedAttempts) || 0);
  if (n <= 1) return 0;
  if (n === 2) return 500;
  if (n === 3) return 1500;
  if (n === 4) return 3000;
  return 5000;
}

/**
 * Evaluate whether an account is currently locked out at `nowMs`.
 */
export function evaluateLockoutState(security = {}, nowMs = Date.now()) {
  const untilMs = security?.lockoutUntil ? new Date(security.lockoutUntil).getTime() : 0;
  const locked = Boolean(untilMs && untilMs > nowMs);
  const remainingSeconds = locked ? Math.max(1, Math.ceil((untilMs - nowMs) / 1000)) : 0;

  return {
    locked,
    remainingSeconds,
    failedAttempts: Number(security?.failedLoginAttempts || 0),
    lockoutUntil: locked ? new Date(untilMs) : null
  };
}

/**
 * Compute the next failure state after an invalid password/2FA attempt.
 */
export function computeNextFailureState(security = {}, nowMs = Date.now(), policyOverride = {}) {
  const policy = { ...getLockoutPolicy(), ...policyOverride };
  const current = evaluateLockoutState(security, nowMs);
  // If a prior lockout already expired, start fresh from 1
  const hadExpiredLockout =
    Boolean(security?.lockoutUntil) && new Date(security.lockoutUntil).getTime() <= nowMs;
  const nextAttempts = hadExpiredLockout ? 1 : current.failedAttempts + 1;

  const shouldLock = nextAttempts >= policy.maxAttempts;
  const lockoutUntil = shouldLock
    ? new Date(nowMs + policy.lockoutMinutes * 60 * 1000)
    : null;
  const delayMs = computeProgressiveDelayMs(nextAttempts);

  return {
    failedLoginAttempts: nextAttempts,
    lockoutUntil,
    lastFailedLoginAt: new Date(nowMs),
    locked: shouldLock,
    lockoutMinutes: shouldLock ? policy.lockoutMinutes : 0,
    delayMs
  };
}

export function computeDeviceFingerprint(ip = "", userAgent = "") {
  const norm = `${String(ip || "127.0.0.1").trim()}|${String(userAgent || "Browser").trim().toLowerCase().slice(0, 200)}`;
  return crypto.createHash("sha256").update(norm).digest("hex").slice(0, 24);
}

function summarizeDeviceLabel(userAgent = "") {
  const ua = String(userAgent || "");
  if (/android/i.test(ua)) return "Android Browser";
  if (/iphone|ipad/i.test(ua)) return "iOS Browser";
  if (/edg\//i.test(ua)) return "Microsoft Edge";
  if (/chrome/i.test(ua)) return "Chrome Browser";
  if (/firefox/i.test(ua)) return "Firefox Browser";
  if (/safari/i.test(ua)) return "Safari Browser";
  return ua.slice(0, 48) || "Web Client";
}

/**
 * Detect suspicious login (new IP/device fingerprint when user already has prior trusted devices),
 * record the device in `user.security.trustedDevices`, and send a security email alert on new devices.
 */
export async function detectAndRecordDevice(userDoc, { ip = "127.0.0.1", userAgent = "Browser", baseUrl = "http://localhost:5000" } = {}) {
  userDoc.security = userDoc.security || {};
  const devices = Array.isArray(userDoc.security.trustedDevices)
    ? userDoc.security.trustedDevices
    : [];

  const deviceHash = computeDeviceFingerprint(ip, userAgent);
  const existing = devices.find(d => d.deviceHash === deviceHash);
  const now = new Date();

  if (existing) {
    existing.lastSeenAt = now;
    existing.ip = String(ip).slice(0, 80);
    existing.userAgent = String(userAgent).slice(0, 300);
    return { suspicious: false, deviceHash, isNewDevice: false };
  }

  const hadPriorDevices = devices.length > 0;
  devices.unshift({
    deviceHash,
    label: summarizeDeviceLabel(userAgent),
    ip: String(ip).slice(0, 80),
    userAgent: String(userAgent).slice(0, 300),
    firstSeenAt: now,
    lastSeenAt: now,
    trusted: true
  });
  userDoc.security.trustedDevices = devices.slice(0, 20);

  if (hadPriorDevices && userDoc.email) {
    const { html, text } = renderEmailTemplate("suspiciousLogin", {
      userName: userDoc.name || "Reader",
      ip: String(ip),
      userAgent: String(userAgent).slice(0, 180),
      timestamp: now.toISOString(),
      appUrl: baseUrl
    });
    await sendMail({
      to: userDoc.email,
      subject: "Security Alert: New Device Sign-In to AI NewsHub",
      html,
      text
    }).catch(() => {});
  }

  return {
    suspicious: hadPriorDevices,
    deviceHash,
    isNewDevice: true
  };
}
