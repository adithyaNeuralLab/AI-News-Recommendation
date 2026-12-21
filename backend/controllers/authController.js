import crypto from "crypto";
import User from "../models/User.js";
import Session from "../models/Session.js";
import {
  clearSessionCookie,
  createSession,
  deleteUserAccount,
  exportUserData,
  hashPassword,
  setSessionCookie,
  verifyPassword
} from "../services/authService.js";
import { sendPasswordResetEmail, sendVerificationEmail } from "../services/mailService.js";
import { assignExperimentArm } from "../services/modelCService.js";
import { isValidEmail, isValidId, sanitizeString } from "../middleware/validate.js";

export async function register(req, res, next) {
  try {
    const name = sanitizeString(req.body?.name, 80);
    const email = sanitizeString(req.body?.email, 160).toLowerCase();
    const password = String(req.body?.password || "");
    const interests = Array.isArray(req.body?.interests) && req.body.interests.length
      ? req.body.interests.map(i => sanitizeString(i, 40)).filter(Boolean)
      : ["Technology", "AI"];

    if (name.length < 2) return res.status(400).json({ message: "Name must be at least 2 characters" });
    if (!isValidEmail(email)) return res.status(400).json({ message: "Valid email is required" });
    if (password.length < 8) return res.status(400).json({ message: "Password must be at least 8 characters" });

    const existing = await User.findOne({ email }).lean();
    if (existing) return res.status(409).json({ message: "Email is already registered" });

    const { hash, salt } = hashPassword(password);
    const verificationToken = crypto.randomBytes(16).toString("hex");
    const userId = `U${Date.now().toString().slice(-6)}`;

    const user = await User.create({
      userId,
      name,
      email,
      role: "reader",
      passwordHash: hash,
      passwordSalt: salt,
      emailVerified: false,
      verificationToken,
      interests,
      experimentGroup: assignExperimentArm(userId),
      onboarding: { completed: false, swipesCount: 0 }
    });

    const session = await createSession(user.userId, req);
    setSessionCookie(res, session.signedToken, session.expiresAt);

    const baseUrl = req.get("host") ? `${req.protocol || "http"}://${req.get("host")}` : "http://localhost:5000";
    await sendVerificationEmail({ user, token: verificationToken, baseUrl }).catch(() => {});

    return res.status(201).json({
      user: {
        userId: user.userId,
        name: user.name,
        email: user.email,
        role: user.role,
        emailVerified: user.emailVerified,
        interests: user.interests
      },
      verificationToken
    });
  } catch (error) {
    return next(error);
  }
}

export async function login(req, res, next) {
  try {
    const email = sanitizeString(req.body?.email, 160).toLowerCase();
    const password = String(req.body?.password || "");

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ message: "Email and password are required" });
    }

    const user = await User.findOne({ email });
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const session = await createSession(user.userId, req);
    setSessionCookie(res, session.signedToken, session.expiresAt);

    return res.json({
      user: {
        userId: user.userId,
        name: user.name,
        email: user.email,
        role: user.role,
        emailVerified: user.emailVerified,
        interests: user.interests
      }
    });
  } catch (error) {
    return next(error);
  }
}

export async function logout(req, res, next) {
  try {
    if (req.authSession?.sessionId) {
      await Session.updateOne({ sessionId: req.authSession.sessionId }, { $set: { revoked: true } });
    }
    clearSessionCookie(res);
    res.setHeader("Clear-Site-Data", '"cookies"');
    return res.json({ message: "Signed out" });
  } catch (error) {
    return next(error);
  }
}

export async function getMe(req, res) {
  if (!req.authUser) return res.json({ authenticated: false, user: null });
  return res.json({
    authenticated: true,
    user: {
      userId: req.authUser.userId,
      name: req.authUser.name,
      email: req.authUser.email,
      role: req.authUser.role,
      emailVerified: req.authUser.emailVerified
    }
  });
}

export async function verifyEmail(req, res, next) {
  try {
    const token = sanitizeString(req.body?.token || req.query?.token, 128);
    if (!token) return res.status(400).json({ message: "Verification token is required" });

    const user = await User.findOneAndUpdate(
      { verificationToken: token },
      { $set: { emailVerified: true, verificationToken: "" } },
      { new: true }
    ).lean();

    if (!user) return res.status(404).json({ message: "Invalid or expired verification token" });
    return res.json({ verified: true, userId: user.userId });
  } catch (error) {
    return next(error);
  }
}

export async function requestPasswordReset(req, res, next) {
  try {
    const email = sanitizeString(req.body?.email, 160).toLowerCase();
    if (!isValidEmail(email)) return res.status(400).json({ message: "Valid email is required" });

    const resetToken = crypto.randomBytes(16).toString("hex");
    const expires = new Date(Date.now() + 30 * 60 * 1000);
    const user = await User.findOneAndUpdate(
      { email },
      { $set: { resetToken, resetTokenExpires: expires } },
      { new: true }
    ).lean();

    if (!user) return res.json({ message: "If the account exists, a reset token was generated." });
    const baseUrl = req.get("host") ? `${req.protocol || "http"}://${req.get("host")}` : "http://localhost:5000";
    await sendPasswordResetEmail({ user, token: resetToken, baseUrl }).catch(() => {});
    return res.json({ message: "Password reset token generated", resetToken });
  } catch (error) {
    return next(error);
  }
}

export async function confirmPasswordReset(req, res, next) {
  try {
    const token = sanitizeString(req.body?.token, 128);
    const newPassword = String(req.body?.newPassword || "");
    if (!token || newPassword.length < 8) {
      return res.status(400).json({ message: "Valid reset token and 8+ character password required" });
    }

    const { hash, salt } = hashPassword(newPassword);
    const user = await User.findOneAndUpdate(
      { resetToken: token, resetTokenExpires: { $gt: new Date() } },
      { $set: { passwordHash: hash, passwordSalt: salt, resetToken: "", resetTokenExpires: null } },
      { new: true }
    ).lean();

    if (!user) return res.status(400).json({ message: "Reset token is invalid or expired" });
    return res.json({ message: "Password updated successfully" });
  } catch (error) {
    return next(error);
  }
}

export async function listSessions(req, res, next) {
  try {
    const targetUserId = req.authUser?.userId || sanitizeString(req.query.userId, 64);
    if (!isValidId(targetUserId)) return res.status(400).json({ message: "Valid userId required" });

    const sessions = await Session.find({ userId: targetUserId, revoked: false })
      .sort({ createdAt: -1 })
      .select("sessionId userAgent ip createdAt expiresAt")
      .lean();
    return res.json(sessions);
  } catch (error) {
    return next(error);
  }
}

export async function revokeSession(req, res, next) {
  try {
    const sessionId = sanitizeString(req.params.sessionId, 80);
    await Session.updateOne({ sessionId }, { $set: { revoked: true } });
    return res.json({ revoked: true, sessionId });
  } catch (error) {
    return next(error);
  }
}

export async function exportData(req, res, next) {
  try {
    const userId = req.authUser?.userId || sanitizeString(req.query.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });

    const data = await exportUserData(userId);
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function deleteAccount(req, res, next) {
  try {
    const userId = req.authUser?.userId || sanitizeString(req.body?.userId || req.query.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });

    await deleteUserAccount(userId);
    clearSessionCookie(res);
    return res.json({ deleted: true, userId });
  } catch (error) {
    return next(error);
  }
}
