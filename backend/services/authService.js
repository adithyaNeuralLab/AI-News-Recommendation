import crypto from "crypto";
import User from "../models/User.js";
import Session from "../models/Session.js";
import Interaction from "../models/Interaction.js";
import Comment from "../models/Comment.js";
import Feedback from "../models/Feedback.js";
import { loadConfig } from "../config/env.js";

const COOKIE_NAME = "ainewshub_session";

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { hash: derived, salt };
}

export function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expectedHash, "hex");
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function signSessionId(sessionId) {
  const { sessionSecret } = loadConfig();
  const sig = crypto.createHmac("sha256", sessionSecret).update(sessionId).digest("hex");
  return `${sessionId}.${sig}`;
}

export function verifySignedSessionCookie(cookieValue) {
  if (!cookieValue || typeof cookieValue !== "string") return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [sessionId, sig] = parts;
  const { sessionSecret } = loadConfig();
  const expected = crypto.createHmac("sha256", sessionSecret).update(sessionId).digest("hex");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return null;
  return crypto.timingSafeEqual(sigBuf, expBuf) ? sessionId : null;
}

export function parseCookies(header = "") {
  const cookies = {};
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    cookies[k] = decodeURIComponent(v);
  }
  return cookies;
}

export async function createSession(userId, req) {
  const sessionId = `S${crypto.randomBytes(16).toString("hex")}`;
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);

  await Session.create({
    sessionId,
    userId,
    userAgent: String(req.get("user-agent") || "Browser").slice(0, 300),
    ip: String(req.ip || "127.0.0.1").slice(0, 80),
    expiresAt
  });

  return {
    sessionId,
    signedToken: signSessionId(sessionId),
    expiresAt,
    cookieName: COOKIE_NAME
  };
}

export function setSessionCookie(res, signedToken, expiresAt) {
  const isProd = process.env.NODE_ENV === "production";
  res.cookie(COOKIE_NAME, signedToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    expires: expiresAt
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: "/" });
}

export async function getSessionFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[COOKIE_NAME];
  const sessionId = verifySignedSessionCookie(raw);
  if (!sessionId) return null;

  const session = await Session.findOne({
    sessionId,
    revoked: false,
    expiresAt: { $gt: new Date() }
  }).lean();

  if (!session) return null;
  const user = await User.findOne({ userId: session.userId }).lean();
  if (!user) return null;

  return { session, user };
}

export async function exportUserData(userId) {
  const [user, interactions, comments, feedback, sessions] = await Promise.all([
    User.findOne({ userId }).select("-passwordHash -passwordSalt -verificationToken -resetToken").lean(),
    Interaction.find({ userId }).lean(),
    Comment.find({ userId }).lean(),
    Feedback.find({ userId }).lean(),
    Session.find({ userId }).select("sessionId userAgent ip createdAt expiresAt revoked").lean()
  ]);
  return {
    exportedAt: new Date().toISOString(),
    user,
    interactions,
    comments,
    feedback,
    sessions
  };
}

export async function deleteUserAccount(userId) {
  await Promise.all([
    User.deleteOne({ userId }),
    Interaction.deleteMany({ userId }),
    Comment.deleteMany({ userId }),
    Feedback.deleteMany({ userId }),
    Session.deleteMany({ userId })
  ]);
}
