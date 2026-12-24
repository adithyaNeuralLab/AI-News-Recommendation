import { Router } from "express";
import {
  confirmPasswordReset,
  createApiKeyHandler,
  deleteAccount,
  disableTotp,
  exportData,
  getCsrfToken,
  getMe,
  getOAuthProviders,
  listApiKeysHandler,
  listSessions,
  listTrustedDevices,
  login,
  logout,
  oauthCallback,
  passkeyLoginOptions,
  passkeyLoginVerify,
  passkeyRegisterOptions,
  passkeyRegisterVerify,
  register,
  requestPasswordReset,
  revokeApiKeyHandler,
  revokeSession,
  revokeTrustedDevice,
  setupTotp,
  startOAuth,
  verifyAndEnableTotp,
  verifyEmail
} from "../controllers/authController.js";

const router = Router();

// Core auth + CSRF double-submit token
router.get("/csrf-token", getCsrfToken);
router.post("/register", register);
router.post("/login", login);
router.post("/logout", logout);
router.get("/me", getMe);
router.post("/verify-email", verifyEmail);
router.post("/password-reset/request", requestPasswordReset);
router.post("/password-reset/confirm", confirmPasswordReset);

// Two-Factor Authentication (TOTP + hashed single-use backup codes)
router.post("/2fa/setup", setupTotp);
router.post("/2fa/verify", verifyAndEnableTotp);
router.post("/2fa/disable", disableTotp);

// OAuth / OIDC (Google & GitHub)
router.get("/oauth/providers", getOAuthProviders);
router.get("/oauth/:provider/start", startOAuth);
router.get("/oauth/:provider/callback", oauthCallback);
router.post("/oauth/:provider/callback", oauthCallback);

// WebAuthn / Passkeys (optional)
router.post("/passkeys/register/options", passkeyRegisterOptions);
router.post("/passkeys/register/verify", passkeyRegisterVerify);
router.post("/passkeys/login/options", passkeyLoginOptions);
router.post("/passkeys/login/verify", passkeyLoginVerify);

// Trusted Devices & Sessions
router.get("/devices", listTrustedDevices);
router.delete("/devices/:deviceHash", revokeTrustedDevice);
router.get("/sessions", listSessions);
router.delete("/sessions/:sessionId", revokeSession);

// Personal Scoped API Keys
router.get("/api-keys", listApiKeysHandler);
router.post("/api-keys", createApiKeyHandler);
router.delete("/api-keys/:keyId", revokeApiKeyHandler);

// GDPR Privacy
router.get("/export", exportData);
router.delete("/account", deleteAccount);

export default router;
