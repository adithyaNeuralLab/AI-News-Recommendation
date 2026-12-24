import crypto from "crypto";
import { loadConfig } from "../config/env.js";

const challengeStore = new Map();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function saveChallenge(key, challenge) {
  challengeStore.set(key, { challenge, expiresAt: Date.now() + CHALLENGE_TTL_MS });
}

function consumeChallenge(key) {
  const entry = challengeStore.get(key);
  challengeStore.delete(key);
  if (!entry || Date.now() > entry.expiresAt) return null;
  return entry.challenge;
}

export function resetWebAuthnChallenges() {
  challengeStore.clear();
}

async function loadSimpleWebAuthn() {
  try {
    return await import("@simplewebauthn/server");
  } catch {
    return null;
  }
}

export async function generatePasskeyRegistrationOptions(user, { rpID, rpName } = {}) {
  const cfg = loadConfig();
  const resolvedRpId = rpID || cfg.webauthnRpId || "localhost";
  const resolvedRpName = rpName || cfg.webauthnRpName || "AI NewsHub";
  const swa = await loadSimpleWebAuthn();

  if (swa?.generateRegistrationOptions) {
    const options = await swa.generateRegistrationOptions({
      rpName: resolvedRpName,
      rpID: resolvedRpId,
      userName: user.email,
      userDisplayName: user.name,
      attestationType: "none",
      excludeCredentials: (user.passkeys || []).map(pk => ({
        id: pk.credentialId,
        transports: pk.transports || []
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "preferred"
      }
    });
    saveChallenge(`reg:${user.userId}`, options.challenge);
    return { options, provider: "@simplewebauthn/server" };
  }

  // Graceful offline/dev fallback challenge when @simplewebauthn/server is not installed
  const challenge = crypto.randomBytes(32).toString("base64url");
  saveChallenge(`reg:${user.userId}`, challenge);
  return {
    provider: "fallback",
    options: {
      challenge,
      rp: { name: resolvedRpName, id: resolvedRpId },
      user: {
        id: Buffer.from(user.userId, "utf8").toString("base64url"),
        name: user.email,
        displayName: user.name
      },
      pubKeyCredParams: [{ alg: -7, type: "public-key" }, { alg: -257, type: "public-key" }],
      timeout: 60000
    }
  };
}

export async function verifyPasskeyRegistration(user, response, { rpID, origin } = {}) {
  const expectedChallenge = consumeChallenge(`reg:${user.userId}`);
  if (!expectedChallenge) {
    const err = new Error("Passkey registration challenge expired or missing");
    err.status = 400;
    throw err;
  }

  const cfg = loadConfig();
  const resolvedRpId = rpID || cfg.webauthnRpId || "localhost";
  const resolvedOrigin = origin || cfg.clientUrl || "http://localhost:5000";
  const swa = await loadSimpleWebAuthn();

  if (swa?.verifyRegistrationResponse) {
    const verification = await swa.verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: resolvedOrigin,
      expectedRPID: resolvedRpId
    });
    if (!verification.verified || !verification.registrationInfo) {
      const err = new Error("Passkey registration verification failed");
      err.status = 400;
      throw err;
    }

    const cred = verification.registrationInfo.credential || verification.registrationInfo;
    const credentialId = String(cred.id || cred.credentialID || "");
    const pubKeyRaw = cred.publicKey || cred.credentialPublicKey;
    const publicKey = Buffer.isBuffer(pubKeyRaw) || pubKeyRaw instanceof Uint8Array
      ? Buffer.from(pubKeyRaw).toString("base64url")
      : String(pubKeyRaw || "");

    return {
      verified: true,
      credentialId,
      publicKey,
      counter: Number(cred.counter || 0),
      transports: Array.isArray(response?.response?.transports) ? response.response.transports : []
    };
  }

  const err = new Error("WebAuthn verification requires @simplewebauthn/server to be installed");
  err.status = 503;
  throw err;
}

export async function generatePasskeyAuthenticationOptions(user, { rpID } = {}) {
  const cfg = loadConfig();
  const resolvedRpId = rpID || cfg.webauthnRpId || "localhost";
  const swa = await loadSimpleWebAuthn();

  if (swa?.generateAuthenticationOptions) {
    const options = await swa.generateAuthenticationOptions({
      rpID: resolvedRpId,
      allowCredentials: (user.passkeys || []).map(pk => ({
        id: pk.credentialId,
        transports: pk.transports || []
      })),
      userVerification: "preferred"
    });
    saveChallenge(`auth:${user.userId}`, options.challenge);
    return { options, provider: "@simplewebauthn/server" };
  }

  const challenge = crypto.randomBytes(32).toString("base64url");
  saveChallenge(`auth:${user.userId}`, challenge);
  return {
    provider: "fallback",
    options: {
      challenge,
      rpId: resolvedRpId,
      allowCredentials: (user.passkeys || []).map(pk => ({
        id: pk.credentialId,
        type: "public-key"
      })),
      timeout: 60000
    }
  };
}

export async function verifyPasskeyAuthentication(user, response, { rpID, origin } = {}) {
  const expectedChallenge = consumeChallenge(`auth:${user.userId}`);
  if (!expectedChallenge) {
    const err = new Error("Passkey authentication challenge expired or missing");
    err.status = 400;
    throw err;
  }

  const credId = String(response?.id || "");
  const stored = (user.passkeys || []).find(pk => pk.credentialId === credId);
  if (!stored) {
    const err = new Error("Passkey credential not recognized for this account");
    err.status = 401;
    throw err;
  }

  const cfg = loadConfig();
  const resolvedRpId = rpID || cfg.webauthnRpId || "localhost";
  const resolvedOrigin = origin || cfg.clientUrl || "http://localhost:5000";
  const swa = await loadSimpleWebAuthn();

  if (swa?.verifyAuthenticationResponse) {
    const verification = await swa.verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: resolvedOrigin,
      expectedRPID: resolvedRpId,
      credential: {
        id: stored.credentialId,
        publicKey: Buffer.from(stored.publicKey, "base64url"),
        counter: Number(stored.counter || 0),
        transports: stored.transports || []
      }
    });
    if (!verification.verified) {
      const err = new Error("Passkey authentication verification failed");
      err.status = 401;
      throw err;
    }
    return {
      verified: true,
      credentialId: stored.credentialId,
      newCounter: Number(verification.authenticationInfo?.newCounter ?? stored.counter + 1)
    };
  }

  const err = new Error("WebAuthn authentication requires @simplewebauthn/server to be installed");
  err.status = 503;
  throw err;
}
