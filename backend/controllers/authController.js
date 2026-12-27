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
import {
  buildOtpAuthUri,
  buildQrSvgDataUrl,
  consumeBackupCode,
  generateBackupCodes,
  generateTotpSecret,
  isTotpMandatoryForUser,
  verifyTotpCode
} from "../services/totpService.js";
import {
  buildOAuthAuthorizationUrl,
  exchangeOAuthCode,
  findOrLinkOAuthUser,
  getOAuthProvidersStatus,
  verifyOAuthState
} from "../services/oauthService.js";
import {
  generatePasskeyAuthenticationOptions,
  generatePasskeyRegistrationOptions,
  verifyPasskeyAuthentication,
  verifyPasskeyRegistration
} from "../services/webauthnService.js";
import {
  computeNextFailureState,
  detectAndRecordDevice,
  evaluateLockoutState
} from "../services/lockoutService.js";
import { recordAuditEvent } from "../services/auditService.js";
import {
  createPersonalApiKey,
  listUserApiKeys,
  revokePersonalApiKey
} from "../services/apiKeyService.js";
import { clearCsrfCookie, issueCsrfCookie } from "../middleware/security.js";
import { isValidEmail, isValidId, sanitizeString } from "../middleware/validate.js";

function resolveBaseUrl(req) {
  return req.get("host") ? `${req.protocol || "http"}://${req.get("host")}` : "http://localhost:5000";
}

function resolveClientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return String(fwd || req.ip || "127.0.0.1").slice(0, 80);
}

function resolveActorUserId(req) {
  return (
    req.authUser?.userId ||
    sanitizeString(req.body?.userId || req.query?.userId || "", 64)
  );
}

export async function getCsrfToken(_req, res) {
  const csrfToken = issueCsrfCookie(res);
  return res.json({ csrfToken });
}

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

    await detectAndRecordDevice(user, {
      ip: resolveClientIp(req),
      userAgent: req.get("user-agent") || "Browser",
      baseUrl: resolveBaseUrl(req)
    });
    await user.save();

    const session = await createSession(user.userId, req);
    setSessionCookie(res, session.signedToken, session.expiresAt);
    const csrfToken = issueCsrfCookie(res);

    await sendVerificationEmail({ user, token: verificationToken, baseUrl: resolveBaseUrl(req) }).catch(() => {});
    await recordAuditEvent({
      req,
      action: "register",
      actorUserId: user.userId,
      actorName: user.name,
      actorRole: user.role,
      targetType: "user",
      targetId: user.userId
    });

    return res.status(201).json({
      user: {
        userId: user.userId,
        name: user.name,
        email: user.email,
        role: user.role,
        emailVerified: user.emailVerified,
        twoFactorEnabled: false,
        interests: user.interests
      },
      csrfToken,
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
    const totpCode = sanitizeString(req.body?.totpCode || "", 12);
    const backupCode = sanitizeString(req.body?.backupCode || "", 24);

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ message: "Email and password are required" });
    }

    const user = await User.findOne({ email });
    if (!user) {
      await recordAuditEvent({
        req,
        action: "login_failed",
        targetType: "user",
        targetId: email,
        status: "failure"
      });
      return res.status(401).json({ message: "Invalid email or password" });
    }

    // Check active account lockout before checking password
    const lockState = evaluateLockoutState(user.security || {});
    if (lockState.locked) {
      await recordAuditEvent({
        req,
        action: "login_locked",
        actorUserId: user.userId,
        actorName: user.name,
        actorRole: user.role,
        targetType: "user",
        targetId: user.userId,
        status: "blocked",
        diff: { remainingSeconds: lockState.remainingSeconds }
      });
      return res.status(423).json({
        message: `Account temporarily locked due to repeated failed attempts. Try again in ${lockState.remainingSeconds}s.`,
        locked: true,
        retryAfterSeconds: lockState.remainingSeconds
      });
    }

    // Verify password
    if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      const nextFail = computeNextFailureState(user.security || {});
      user.security = user.security || {};
      user.security.failedLoginAttempts = nextFail.failedLoginAttempts;
      user.security.lockoutUntil = nextFail.lockoutUntil;
      user.security.lastFailedLoginAt = nextFail.lastFailedLoginAt;
      await user.save();

      await recordAuditEvent({
        req,
        action: nextFail.locked ? "login_locked" : "login_failed",
        actorUserId: user.userId,
        actorName: user.name,
        actorRole: user.role,
        targetType: "user",
        targetId: user.userId,
        status: nextFail.locked ? "blocked" : "failure",
        diff: { failedLoginAttempts: nextFail.failedLoginAttempts, delayMs: nextFail.delayMs }
      });

      // Apply progressive delay outside test environment to throttle brute-force attempts
      if (nextFail.delayMs > 0 && process.env.NODE_ENV !== "test") {
        await new Promise(resolve => setTimeout(resolve, nextFail.delayMs));
      }

      if (nextFail.locked) {
        return res.status(423).json({
          message: `Account locked for ${nextFail.lockoutMinutes} minutes after repeated failed sign-in attempts.`,
          locked: true,
          retryAfterSeconds: nextFail.lockoutMinutes * 60,
          delayMs: nextFail.delayMs
        });
      }

      return res.status(401).json({
        message: "Invalid email or password",
        failedAttempts: nextFail.failedLoginAttempts,
        delayMs: nextFail.delayMs
      });
    }

    // Enforce optional mandatory 2FA for admins
    if (isTotpMandatoryForUser(user) && !user.twoFactor?.enabled) {
      return res.status(403).json({
        requiresTwoFactorSetup: true,
        message: "Two-factor authentication (TOTP) is mandatory for admin accounts."
      });
    }

    // Enforce TOTP / single-use backup code when 2FA is enabled
    if (user.twoFactor?.enabled) {
      if (!totpCode && !backupCode) {
        return res.status(200).json({
          requiresTwoFactor: true,
          methods: ["totp", "backupCode"],
          message: "Enter your 6-digit authenticator code or a single-use backup code."
        });
      }

      let passed2fa = false;
      let usedBackup = false;

      if (totpCode) {
        const check = verifyTotpCode(user.twoFactor.secret, totpCode);
        passed2fa = check.valid;
      } else if (backupCode) {
        const consumed = consumeBackupCode(user.twoFactor.backupCodes || [], backupCode);
        passed2fa = consumed.valid;
        usedBackup = consumed.valid;
      }

      if (!passed2fa) {
        const nextFail = computeNextFailureState(user.security || {});
        user.security = user.security || {};
        user.security.failedLoginAttempts = nextFail.failedLoginAttempts;
        user.security.lockoutUntil = nextFail.lockoutUntil;
        user.security.lastFailedLoginAt = nextFail.lastFailedLoginAt;
        await user.save();

        await recordAuditEvent({
          req,
          action: "login_failed",
          actorUserId: user.userId,
          actorName: user.name,
          actorRole: user.role,
          targetType: "user",
          targetId: user.userId,
          status: "failure",
          diff: { reason: "invalid_2fa_code" }
        });

        return res.status(401).json({
          message: "Invalid two-factor authentication or backup code",
          requiresTwoFactor: true
        });
      }

      if (usedBackup) {
        user.markModified("twoFactor.backupCodes");
      }
    }

    // Reset lockout counters & check suspicious new device/IP
    user.security = user.security || {};
    user.security.failedLoginAttempts = 0;
    user.security.lockoutUntil = null;

    const deviceInfo = await detectAndRecordDevice(user, {
      ip: resolveClientIp(req),
      userAgent: req.get("user-agent") || "Browser",
      baseUrl: resolveBaseUrl(req)
    });
    await user.save();

    const session = await createSession(user.userId, req);
    setSessionCookie(res, session.signedToken, session.expiresAt);
    const csrfToken = issueCsrfCookie(res);

    await recordAuditEvent({
      req,
      action: deviceInfo.suspicious ? "suspicious_login" : "login_success",
      actorUserId: user.userId,
      actorName: user.name,
      actorRole: user.role,
      targetType: "user",
      targetId: user.userId,
      diff: { newDevice: deviceInfo.isNewDevice, deviceHash: deviceInfo.deviceHash }
    });

    return res.json({
      user: {
        userId: user.userId,
        name: user.name,
        email: user.email,
        role: user.role,
        emailVerified: user.emailVerified,
        twoFactorEnabled: Boolean(user.twoFactor?.enabled),
        interests: user.interests
      },
      csrfToken,
      suspiciousDeviceDetected: deviceInfo.suspicious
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
    await recordAuditEvent({
      req,
      action: "logout",
      targetType: "session",
      targetId: req.authSession?.sessionId || ""
    });
    clearSessionCookie(res);
    clearCsrfCookie(res);
    res.setHeader("Clear-Site-Data", '"cookies"');
    return res.json({ message: "Signed out" });
  } catch (error) {
    return next(error);
  }
}

export async function getMe(req, res) {
  if (!req.authUser) return res.json({ authenticated: false, user: null });
  const csrfToken = issueCsrfCookie(res);
  return res.json({
    authenticated: true,
    csrfToken,
    authMethod: req.authApiKey ? "api_key" : "session",
    user: {
      userId: req.authUser.userId,
      name: req.authUser.name,
      email: req.authUser.email,
      role: req.authUser.role,
      emailVerified: req.authUser.emailVerified,
      twoFactorEnabled: Boolean(req.authUser.twoFactor?.enabled),
      oauthProviders: (req.authUser.oauthAccounts || []).map(a => a.provider),
      passkeyCount: (req.authUser.passkeys || []).length
    }
  });
}

// ---------------------------------------------------------------------------
// Two-Factor Authentication (TOTP + Hashed Single-Use Backup Codes)
// ---------------------------------------------------------------------------

export async function setupTotp(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });

    const user = await User.findOne({ userId });
    if (!user) return res.status(404).json({ message: "User not found" });

    const secret = generateTotpSecret();
    user.twoFactor = user.twoFactor || {};
    user.twoFactor.pendingSecret = secret;
    await user.save();

    const otpauthUri = buildOtpAuthUri({ secret, email: user.email });
    const qrSvgDataUrl = buildQrSvgDataUrl(otpauthUri);

    return res.json({
      secret,
      otpauthUri,
      qrSvgDataUrl,
      message: "Scan the QR code or enter the secret in your authenticator app, then submit a 6-digit code to activate 2FA."
    });
  } catch (error) {
    return next(error);
  }
}

export async function verifyAndEnableTotp(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const code = sanitizeString(req.body?.code || "", 12);
    if (!isValidId(userId) || !code) {
      return res.status(400).json({ message: "Valid userId and 6-digit TOTP code required" });
    }

    const user = await User.findOne({ userId });
    if (!user) return res.status(404).json({ message: "User not found" });

    const pendingSecret = user.twoFactor?.pendingSecret || "";
    if (!pendingSecret) {
      return res.status(400).json({ message: "No pending 2FA setup found. Call /auth/2fa/setup first." });
    }

    const check = verifyTotpCode(pendingSecret, code);
    if (!check.valid) {
      return res.status(400).json({ message: "Invalid 6-digit authenticator code" });
    }

    const { plainCodes, hashedCodes } = generateBackupCodes(8);
    user.twoFactor = {
      enabled: true,
      secret: pendingSecret,
      pendingSecret: "",
      backupCodes: hashedCodes,
      enabledAt: new Date()
    };
    await user.save();

    await recordAuditEvent({
      req,
      action: "totp_enabled",
      actorUserId: user.userId,
      actorName: user.name,
      actorRole: user.role,
      targetType: "user",
      targetId: user.userId
    });

    return res.json({
      enabled: true,
      backupCodes: plainCodes,
      message: "Two-factor authentication enabled. Store these single-use backup codes safely — they are only shown once."
    });
  } catch (error) {
    return next(error);
  }
}

export async function disableTotp(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const code = sanitizeString(req.body?.code || "", 24);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });

    const user = await User.findOne({ userId });
    if (!user) return res.status(404).json({ message: "User not found" });
    if (!user.twoFactor?.enabled) {
      return res.json({ enabled: false, message: "2FA is already disabled" });
    }

    if (process.env.REQUIRE_ADMIN_2FA === "true" && user.role === "admin") {
      return res.status(403).json({ message: "2FA cannot be disabled while REQUIRE_ADMIN_2FA is enforced" });
    }

    const totpCheck = verifyTotpCode(user.twoFactor.secret, code);
    const backupCheck = totpCheck.valid ? { valid: true } : consumeBackupCode(user.twoFactor.backupCodes || [], code);
    if (!totpCheck.valid && !backupCheck.valid) {
      return res.status(401).json({ message: "Provide a valid TOTP code or backup code to disable 2FA" });
    }

    user.twoFactor = {
      enabled: false,
      secret: "",
      pendingSecret: "",
      backupCodes: [],
      enabledAt: null
    };
    await user.save();

    await recordAuditEvent({
      req,
      action: "totp_disabled",
      actorUserId: user.userId,
      actorName: user.name,
      actorRole: user.role,
      targetType: "user",
      targetId: user.userId
    });

    return res.json({ enabled: false, message: "Two-factor authentication disabled" });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// OAuth / OIDC (Google & GitHub) with Verified-Email Account Linking
// ---------------------------------------------------------------------------

export async function getOAuthProviders(_req, res) {
  return res.json(getOAuthProvidersStatus());
}

export async function startOAuth(req, res, next) {
  try {
    const provider = sanitizeString(req.params.provider, 20).toLowerCase();
    const authData = buildOAuthAuthorizationUrl(provider, { baseUrl: resolveBaseUrl(req) });
    if (req.query?.redirect === "true") {
      return res.redirect(authData.url);
    }
    return res.json(authData);
  } catch (error) {
    return next(error);
  }
}

export async function oauthCallback(req, res, next) {
  try {
    const provider = sanitizeString(req.params.provider, 20).toLowerCase();
    const code = sanitizeString(req.query?.code || req.body?.code || "", 500);
    const state = sanitizeString(req.query?.state || req.body?.state || "", 500);

    if (!code || !verifyOAuthState(state, provider)) {
      return res.status(400).json({ message: "Invalid or expired OAuth state or code" });
    }

    const identity = await exchangeOAuthCode(provider, code, { baseUrl: resolveBaseUrl(req) });
    const { user, linked, created } = await findOrLinkOAuthUser(identity);

    await detectAndRecordDevice(user, {
      ip: resolveClientIp(req),
      userAgent: req.get("user-agent") || "OAuth Browser",
      baseUrl: resolveBaseUrl(req)
    });
    await user.save();

    const session = await createSession(user.userId, req);
    setSessionCookie(res, session.signedToken, session.expiresAt);
    const csrfToken = issueCsrfCookie(res);

    await recordAuditEvent({
      req,
      action: "oauth_login",
      actorUserId: user.userId,
      actorName: user.name,
      actorRole: user.role,
      targetType: "oauth",
      targetId: provider,
      diff: { linked, created }
    });

    if ((req.headers.accept || "").includes("text/html")) {
      return res.redirect("/");
    }

    return res.json({
      authenticated: true,
      provider,
      linked,
      created,
      csrfToken,
      user: {
        userId: user.userId,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// WebAuthn / Passkeys (Optional via @simplewebauthn/server)
// ---------------------------------------------------------------------------

export async function passkeyRegisterOptions(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });
    const user = await User.findOne({ userId }).lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const data = await generatePasskeyRegistrationOptions(user);
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function passkeyRegisterVerify(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });
    const user = await User.findOne({ userId });
    if (!user) return res.status(404).json({ message: "User not found" });

    const verified = await verifyPasskeyRegistration(user, req.body?.response, {
      origin: resolveBaseUrl(req)
    });

    user.passkeys = user.passkeys || [];
    user.passkeys.push({
      credentialId: verified.credentialId,
      publicKey: verified.publicKey,
      counter: verified.counter,
      transports: verified.transports,
      deviceLabel: sanitizeString(req.body?.deviceLabel || "Passkey Device", 120)
    });
    await user.save();

    return res.status(201).json({
      registered: true,
      credentialId: verified.credentialId
    });
  } catch (error) {
    return next(error);
  }
}

export async function passkeyLoginOptions(req, res, next) {
  try {
    const email = sanitizeString(req.body?.email || req.query?.email || "", 160).toLowerCase();
    if (!isValidEmail(email)) return res.status(400).json({ message: "Valid email required" });
    const user = await User.findOne({ email }).lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const data = await generatePasskeyAuthenticationOptions(user);
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function passkeyLoginVerify(req, res, next) {
  try {
    const email = sanitizeString(req.body?.email || "", 160).toLowerCase();
    if (!isValidEmail(email)) return res.status(400).json({ message: "Valid email required" });
    const user = await User.findOne({ email });
    if (!user) return res.status(404).json({ message: "User not found" });

    const verified = await verifyPasskeyAuthentication(user, req.body?.response, {
      origin: resolveBaseUrl(req)
    });

    const pk = (user.passkeys || []).find(p => p.credentialId === verified.credentialId);
    if (pk) {
      pk.counter = verified.newCounter;
      pk.lastUsedAt = new Date();
    }
    await user.save();

    const session = await createSession(user.userId, req);
    setSessionCookie(res, session.signedToken, session.expiresAt);
    const csrfToken = issueCsrfCookie(res);

    await recordAuditEvent({
      req,
      action: "passkey_login",
      actorUserId: user.userId,
      actorName: user.name,
      actorRole: user.role,
      targetType: "user",
      targetId: user.userId
    });

    return res.json({
      authenticated: true,
      csrfToken,
      user: {
        userId: user.userId,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Trusted Devices & Personal Scoped API Keys
// ---------------------------------------------------------------------------

export async function listTrustedDevices(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });
    const user = await User.findOne({ userId }).select("userId security.trustedDevices").lean();
    if (!user) return res.status(404).json({ message: "User not found" });
    return res.json(user.security?.trustedDevices || []);
  } catch (error) {
    return next(error);
  }
}

export async function revokeTrustedDevice(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const deviceHash = sanitizeString(req.params.deviceHash, 64);
    if (!isValidId(userId) || !deviceHash) {
      return res.status(400).json({ message: "Valid userId and deviceHash required" });
    }

    await User.updateOne(
      { userId },
      { $pull: { "security.trustedDevices": { deviceHash } } }
    );
    await recordAuditEvent({
      req,
      action: "device_revoked",
      actorUserId: userId,
      targetType: "device",
      targetId: deviceHash
    });
    return res.json({ revoked: true, deviceHash });
  } catch (error) {
    return next(error);
  }
}

export async function listApiKeysHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });
    const keys = await listUserApiKeys(userId);
    return res.json(keys);
  } catch (error) {
    return next(error);
  }
}

export async function createApiKeyHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const name = sanitizeString(req.body?.name || "", 80);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });
    if (name.length < 2) return res.status(400).json({ message: "API key name must be at least 2 characters" });

    const user = await User.findOne({ userId }).select("userId name role").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const created = await createPersonalApiKey({
      userId,
      name,
      plan: req.body?.plan || "free",
      scopes: req.body?.scopes,
      rateLimitPerMinute: req.body?.rateLimitPerMinute
    });

    await recordAuditEvent({
      req,
      action: "api_key_created",
      actorUserId: user.userId,
      actorName: user.name,
      actorRole: user.role,
      targetType: "api_key",
      targetId: created.keyId,
      diff: { scopes: created.scopes, rateLimitPerMinute: created.rateLimitPerMinute }
    });

    return res.status(201).json(created);
  } catch (error) {
    return next(error);
  }
}

export async function revokeApiKeyHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const keyId = sanitizeString(req.params.keyId, 64);
    if (!isValidId(userId) || !isValidId(keyId)) {
      return res.status(400).json({ message: "Valid userId and keyId required" });
    }

    const revoked = await revokePersonalApiKey({ userId, keyId });
    if (!revoked) return res.status(404).json({ message: "API key not found" });

    await recordAuditEvent({
      req,
      action: "api_key_revoked",
      actorUserId: userId,
      targetType: "api_key",
      targetId: keyId
    });

    return res.json({ revoked: true, key: revoked });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Existing Email Verification, Password Reset, Sessions & GDPR Endpoints
// ---------------------------------------------------------------------------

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
    await sendPasswordResetEmail({ user, token: resetToken, baseUrl: resolveBaseUrl(req) }).catch(() => {});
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
      {
        $set: {
          passwordHash: hash,
          passwordSalt: salt,
          resetToken: "",
          resetTokenExpires: null,
          "security.failedLoginAttempts": 0,
          "security.lockoutUntil": null
        }
      },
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

    await recordAuditEvent({
      req,
      action: "account_deleted",
      actorUserId: userId,
      targetType: "user",
      targetId: userId
    });
    await deleteUserAccount(userId);
    clearSessionCookie(res);
    clearCsrfCookie(res);
    return res.json({ deleted: true, userId });
  } catch (error) {
    return next(error);
  }
}
