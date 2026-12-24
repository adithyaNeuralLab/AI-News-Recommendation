import crypto from "crypto";
import User from "../models/User.js";
import { loadConfig } from "../config/env.js";
import { assignExperimentArm } from "./modelCService.js";

let customOAuthFetchImpl = null;

export function setOAuthFetchImpl(fn) {
  customOAuthFetchImpl = typeof fn === "function" ? fn : null;
}

export function resetOAuthService() {
  customOAuthFetchImpl = null;
}

export function getOAuthProviderConfig(provider) {
  const cfg = loadConfig();
  if (provider === "google") {
    return {
      provider: "google",
      configured: Boolean(cfg.googleClientId && cfg.googleClientSecret),
      clientId: cfg.googleClientId,
      clientSecret: cfg.googleClientSecret,
      redirectUri: cfg.googleRedirectUri,
      authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      userInfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
      scope: "openid email profile"
    };
  }
  if (provider === "github") {
    return {
      provider: "github",
      configured: Boolean(cfg.githubClientId && cfg.githubClientSecret),
      clientId: cfg.githubClientId,
      clientSecret: cfg.githubClientSecret,
      redirectUri: cfg.githubRedirectUri,
      authUrl: "https://github.com/login/oauth/authorize",
      tokenUrl: "https://github.com/login/oauth/access_token",
      userInfoUrl: "https://api.github.com/user",
      emailsUrl: "https://api.github.com/user/emails",
      scope: "read:user user:email"
    };
  }
  return null;
}

export function getOAuthProvidersStatus() {
  return {
    google: { configured: getOAuthProviderConfig("google").configured },
    github: { configured: getOAuthProviderConfig("github").configured }
  };
}

export function createOAuthState(provider, ttlMs = 10 * 60 * 1000) {
  const { sessionSecret } = loadConfig();
  const payload = Buffer.from(
    JSON.stringify({ provider, nonce: crypto.randomBytes(10).toString("hex"), exp: Date.now() + ttlMs }),
    "utf8"
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", sessionSecret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyOAuthState(state, expectedProvider) {
  const parts = String(state || "").split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const { sessionSecret } = loadConfig();
  const expected = crypto.createHmac("sha256", sessionSecret).update(payload).digest("base64url");
  const sBuf = Buffer.from(sig, "utf8");
  const eBuf = Buffer.from(expected, "utf8");
  if (sBuf.length !== eBuf.length || !crypto.timingSafeEqual(sBuf, eBuf)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return parsed.provider === expectedProvider && Date.now() <= parsed.exp;
  } catch {
    return false;
  }
}

export function buildOAuthAuthorizationUrl(provider, { baseUrl = "http://localhost:5000" } = {}) {
  const cfg = getOAuthProviderConfig(provider);
  if (!cfg) throw new Error("Unsupported OAuth provider");
  if (!cfg.configured) {
    const err = new Error(`OAuth provider '${provider}' is not configured in environment variables`);
    err.status = 503;
    throw err;
  }

  const state = createOAuthState(provider);
  const redirectUri =
    cfg.redirectUri || `${baseUrl.replace(/\/$/, "")}/api/v1/auth/oauth/${provider}/callback`;

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: cfg.scope,
    state
  });

  if (provider === "google") {
    params.set("access_type", "online");
    params.set("prompt", "select_account");
  }

  return { url: `${cfg.authUrl}?${params.toString()}`, state, redirectUri };
}

export async function exchangeOAuthCode(provider, code, { baseUrl = "http://localhost:5000", fetchImpl = null } = {}) {
  const cfg = getOAuthProviderConfig(provider);
  if (!cfg || !cfg.configured) {
    const err = new Error(`OAuth provider '${provider}' is not configured`);
    err.status = 503;
    throw err;
  }

  const fetcher = fetchImpl || customOAuthFetchImpl || globalThis.fetch;
  const redirectUri =
    cfg.redirectUri || `${baseUrl.replace(/\/$/, "")}/api/v1/auth/oauth/${provider}/callback`;

  const tokenRes = await fetcher(cfg.tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: "authorization_code"
    })
  });

  if (!tokenRes.ok) {
    throw new Error(`OAuth token exchange failed (${tokenRes.status})`);
  }
  const tokenData = await tokenRes.json();
  const accessToken = tokenData.access_token;
  if (!accessToken) throw new Error("OAuth provider did not return an access_token");

  const profileRes = await fetcher(cfg.userInfoUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      "User-Agent": "AI-NewsHub-OAuth"
    }
  });
  if (!profileRes.ok) {
    throw new Error(`OAuth profile fetch failed (${profileRes.status})`);
  }
  const profile = await profileRes.json();

  if (provider === "google") {
    return {
      provider: "google",
      providerId: String(profile.sub || profile.id || ""),
      email: String(profile.email || "").toLowerCase(),
      emailVerified: Boolean(profile.email_verified),
      name: String(profile.name || profile.given_name || "Google Reader").slice(0, 80)
    };
  }

  // GitHub: fetch verified primary email if not directly verified on profile
  let email = String(profile.email || "").toLowerCase();
  let emailVerified = false;
  if (cfg.emailsUrl) {
    const emailsRes = await fetcher(cfg.emailsUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "User-Agent": "AI-NewsHub-OAuth"
      }
    }).catch(() => null);
    if (emailsRes?.ok) {
      const list = await emailsRes.json();
      const primary = (Array.isArray(list) ? list : []).find(e => e.primary && e.verified)
        || (Array.isArray(list) ? list : []).find(e => e.verified);
      if (primary) {
        email = String(primary.email || "").toLowerCase();
        emailVerified = true;
      }
    }
  }

  return {
    provider: "github",
    providerId: String(profile.id || ""),
    email,
    emailVerified,
    name: String(profile.name || profile.login || "GitHub Reader").slice(0, 80)
  };
}

/**
 * Find an existing user by linked OAuth providerId or link by VERIFIED email;
 * otherwise create a new reader account.
 */
export async function findOrLinkOAuthUser({ provider, providerId, email, emailVerified, name }) {
  if (!provider || !providerId) {
    throw new Error("Invalid OAuth identity payload");
  }

  // 1. Existing linked OAuth identity
  let user = await User.findOne({
    "oauthAccounts.provider": provider,
    "oauthAccounts.providerId": String(providerId)
  });
  if (user) return { user, linked: false, created: false };

  // 2. Account linking ONLY by verified email (prevents unverified email takeover)
  const normEmail = String(email || "").trim().toLowerCase();
  if (normEmail) {
    user = await User.findOne({ email: normEmail });
    if (user) {
      if (!emailVerified) {
        const err = new Error(
          "An account with this email already exists. Verify your email with the OAuth provider before linking."
        );
        err.status = 409;
        throw err;
      }
      user.oauthAccounts = user.oauthAccounts || [];
      user.oauthAccounts.push({
        provider,
        providerId: String(providerId),
        email: normEmail,
        linkedAt: new Date()
      });
      user.emailVerified = true;
      await user.save();
      return { user, linked: true, created: false };
    }
  }

  if (!normEmail) {
    const err = new Error("OAuth account must expose a verified email address to sign in");
    err.status = 400;
    throw err;
  }

  const userId = `U${Date.now().toString().slice(-6)}`;
  const created = await User.create({
    userId,
    name: String(name || "Reader").slice(0, 80),
    email: normEmail,
    role: "reader",
    emailVerified: Boolean(emailVerified),
    interests: ["Technology", "AI"],
    experimentGroup: assignExperimentArm(userId),
    oauthAccounts: [
      {
        provider,
        providerId: String(providerId),
        email: normEmail,
        linkedAt: new Date()
      }
    ],
    onboarding: { completed: false, swipesCount: 0 }
  });

  return { user: created, linked: false, created: true };
}
