import { api } from "./api.js";
import { escapeHtml, formatDate } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";

const authModal = document.getElementById("authModal");
const authModalBody = document.getElementById("authModalBody");

let pendingTotpSetup = null;
let latestBackupCodes = [];
let latestRawApiKey = null;

function base64UrlToBuffer(value) {
  const padded = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + "=".repeat(padLen));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function bufferToBase64Url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function renderAuthBody({ onAuthChanged }) {
  if (!authModalBody) return;

  const activeUserId = appState.authUser?.userId || appState.currentUserId;

  const [meRes, oauthProviders, sessions, devices, apiKeys] = await Promise.all([
    api.authMe().catch(() => ({ authenticated: false, user: null })),
    api.getOAuthProviders().catch(() => ({ google: { configured: false }, github: { configured: false } })),
    activeUserId ? api.listSessions(activeUserId).catch(() => []) : Promise.resolve([]),
    activeUserId ? api.listTrustedDevices(activeUserId).catch(() => []) : Promise.resolve([]),
    activeUserId ? api.listApiKeys(activeUserId).catch(() => []) : Promise.resolve([])
  ]);

  appState.authUser = meRes.user;
  const effectiveUserId = meRes.user?.userId || appState.currentUserId;
  const twoFactorEnabled = Boolean(meRes.user?.twoFactorEnabled);

  authModalBody.innerHTML = `
    <div class="breakdown-box">
      <strong>Session Status:</strong>
      <span>${meRes.authenticated
        ? `Signed in as ${escapeHtml(meRes.user.name)} (${escapeHtml(meRes.user.role)}) &bull; 2FA: ${twoFactorEnabled ? "Enabled" : "Off"} &bull; Passkeys: ${escapeHtml(meRes.user.passkeyCount || 0)}`
        : "Using local demo reader switcher (sign in below for password-protected HttpOnly + CSRF-hardened session)."}</span>
      ${meRes.authenticated
        ? `<div class="card-actions"><button type="button" id="logoutBtn" class="btn btn-sm btn-secondary">Sign Out</button></div>`
        : ""}
    </div>

    <div class="form-row-2">
      <form id="loginForm" class="stack-form">
        <h3>Sign In</h3>
        <div class="form-field">
          <label for="loginEmail">Email</label>
          <input type="email" id="loginEmail" required autocomplete="username">
        </div>
        <div class="form-field">
          <label for="loginPassword">Password</label>
          <input type="password" id="loginPassword" required autocomplete="current-password">
        </div>
        <div id="login2faGroup" class="form-field" hidden>
          <label for="login2faCode">2FA Authenticator Code or Single-Use Backup Code</label>
          <input type="text" id="login2faCode" placeholder="123456 or ABCD-EFGH" autocomplete="one-time-code">
        </div>
        <div class="card-actions">
          <button type="submit" class="btn btn-primary">Sign In</button>
          <button type="button" id="passkeyLoginBtn" class="btn btn-secondary">Sign In with Passkey</button>
        </div>
        <div class="oauth-btn-row">
          <button type="button" class="btn btn-sm btn-secondary" data-oauth-provider="google">
            Google OAuth ${oauthProviders.google?.configured ? "(Ready)" : "(Env Required)"}
          </button>
          <button type="button" class="btn btn-sm btn-secondary" data-oauth-provider="github">
            GitHub OAuth ${oauthProviders.github?.configured ? "(Ready)" : "(Env Required)"}
          </button>
        </div>
      </form>

      <form id="registerForm" class="stack-form">
        <h3>Create Secure Account</h3>
        <div class="form-field">
          <label for="regName">Name</label>
          <input type="text" id="regName" required minlength="2" autocomplete="name">
        </div>
        <div class="form-field">
          <label for="regEmail">Email</label>
          <input type="email" id="regEmail" required autocomplete="email">
        </div>
        <div class="form-field">
          <label for="regPassword">Password (8+ chars)</label>
          <input type="password" id="regPassword" required minlength="8" autocomplete="new-password">
        </div>
        <button type="submit" class="btn btn-secondary">Register</button>
      </form>
    </div>

    <div class="breakdown-box">
      <h3>Two-Factor Authentication (TOTP) &amp; Passkeys</h3>
      <p class="muted">Protect your account with RFC 6238 TOTP authenticator codes, hashed single-use backup codes, or WebAuthn Passkeys.</p>
      <div class="card-actions">
        ${!twoFactorEnabled
          ? `<button type="button" id="setupTotpBtn" class="btn btn-sm btn-primary">Enable 2FA (QR Code)</button>`
          : `<span class="trust-badge" data-level="Verified">2FA Active</span>`}
        <button type="button" id="registerPasskeyBtn" class="btn btn-sm btn-secondary">Register Passkey</button>
      </div>

      ${pendingTotpSetup
        ? `<div class="totp-setup-box">
            <img class="qr-preview" src="${escapeHtml(pendingTotpSetup.qrSvgDataUrl)}" alt="TOTP authenticator QR code">
            <p class="muted">Secret key: <code>${escapeHtml(pendingTotpSetup.secret)}</code></p>
            <form id="verifyTotpForm" class="audit-filter-bar">
              <label for="verifyTotpInput" class="visually-hidden">6-digit authenticator code</label>
              <input type="text" id="verifyTotpInput" placeholder="Enter 6-digit code" required maxlength="10" autocomplete="one-time-code">
              <button type="submit" class="btn btn-sm btn-primary">Verify &amp; Activate 2FA</button>
            </form>
          </div>`
        : ""}

      ${latestBackupCodes.length
        ? `<div class="api-key-reveal">
            <strong>Save these single-use backup codes now (shown only once):</strong>
            <div class="backup-codes-grid">
              ${latestBackupCodes.map(c => `<code class="backup-code-chip">${escapeHtml(c)}</code>`).join("")}
            </div>
          </div>`
        : ""}

      ${twoFactorEnabled
        ? `<form id="disableTotpForm" class="audit-filter-bar">
            <label for="disableTotpInput" class="visually-hidden">Current TOTP or backup code</label>
            <input type="text" id="disableTotpInput" placeholder="TOTP or backup code to disable 2FA" required>
            <button type="submit" class="btn btn-sm btn-danger">Disable 2FA</button>
          </form>`
        : ""}
    </div>

    <div class="breakdown-box">
      <h3>Personal API Keys (${escapeHtml(apiKeys.length)})</h3>
      <form id="createApiKeyForm" class="audit-filter-bar">
        <label for="apiKeyNameInput" class="visually-hidden">API key label</label>
        <input type="text" id="apiKeyNameInput" placeholder="Key label (e.g. CLI Digest Reader)" required minlength="2">
        <label for="apiKeyPlanSelect" class="visually-hidden">API usage plan</label>
        <select id="apiKeyPlanSelect" aria-label="API usage plan">
          <option value="free">Free Plan</option>
          <option value="pro">Pro Plan</option>
        </select>
        <div class="scope-checkbox-row">
          <label><input type="checkbox" id="apiKeyScopeRead" checked> read</label>
          <label><input type="checkbox" id="apiKeyScopeWrite"> write</label>
        </div>
        <label for="apiKeyRateInput" class="visually-hidden">Rate limit per minute</label>
        <input type="number" id="apiKeyRateInput" value="60" min="5" max="1000" title="Requests per minute">
        <button type="submit" class="btn btn-sm btn-primary">Create Key</button>
      </form>

      ${latestRawApiKey
        ? `<div class="api-key-reveal">
            <strong>Copy your new API key now (hashed at rest &mdash; shown only once):</strong>
            <code class="telegram-cmd">${escapeHtml(latestRawApiKey)}</code>
          </div>`
        : ""}

      ${apiKeys.length
        ? `<ul class="timeline-list">${apiKeys
            .map(
              k => `
              <li class="timeline-item">
                <div>
                  <strong>${escapeHtml(k.name)}</strong> (<code>${escapeHtml(k.prefix)}...</code>)
                  <div class="news-meta">
                    Scopes: ${escapeHtml((k.scopes || []).join(", "))} &bull;
                    Limit: ${escapeHtml(k.rateLimitPerMinute)}/min &bull;
                    Last used: ${escapeHtml(k.lastUsedAt ? formatDate(k.lastUsedAt) : "Never")} &bull;
                    Status: ${k.revoked ? "Revoked" : "Active"}
                  </div>
                </div>
                ${!k.revoked
                  ? `<button type="button" class="btn btn-sm btn-ghost" data-revoke-apikey="${escapeHtml(k.keyId)}">Revoke</button>`
                  : ""}
              </li>
            `
            )
            .join("")}</ul>`
        : `<p class="muted">No personal API keys created yet.</p>`}
    </div>

    <div class="breakdown-box">
      <h3>Trusted Devices (${escapeHtml(devices.length)})</h3>
      ${devices.length
        ? `<ul class="timeline-list">${devices
            .map(
              d => `
              <li class="timeline-item">
                <div>
                  <strong>${escapeHtml(d.label || "Browser Device")}</strong>
                  <div class="news-meta">IP: ${escapeHtml(d.ip || "unknown")} &bull; Last seen: ${escapeHtml(formatDate(d.lastSeenAt || d.firstSeenAt))}</div>
                </div>
                <button type="button" class="btn btn-sm btn-ghost" data-revoke-device="${escapeHtml(d.deviceHash)}">Revoke Device</button>
              </li>
            `
            )
            .join("")}</ul>`
        : `<p class="muted">No trusted devices recorded yet.</p>`}
    </div>

    <div class="breakdown-box">
      <h3>Active Sessions (${escapeHtml(sessions.length)})</h3>
      ${sessions.length
        ? `<ul class="timeline-list">${sessions
            .map(
              s => `
              <li class="timeline-item">
                <span>${escapeHtml(s.userAgent)} &bull; ${escapeHtml(formatDate(s.createdAt))}</span>
                <button type="button" class="btn btn-sm btn-ghost" data-revoke-session="${escapeHtml(s.sessionId)}">Revoke</button>
              </li>
            `
            )
            .join("")}</ul>`
        : `<p class="muted">No active cookie sessions for this profile.</p>`}
    </div>

    <div class="modal-footer">
      <button type="button" id="exportGdprBtn" class="btn btn-secondary">Export My Data (JSON)</button>
      <button type="button" id="deleteGdprBtn" class="btn btn-danger">Delete Active Reader Data</button>
    </div>
  `;

  document.getElementById("loginForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const codeInput = document.getElementById("login2faCode")?.value.trim() || "";
      const payload = {
        email: document.getElementById("loginEmail").value.trim(),
        password: document.getElementById("loginPassword").value
      };
      if (codeInput) {
        if (/^\d{6}$/.test(codeInput)) payload.totpCode = codeInput;
        else payload.backupCode = codeInput;
      }

      const res = await api.login(payload);
      if (res.requiresTwoFactor) {
        const group = document.getElementById("login2faGroup");
        if (group) group.hidden = false;
        document.getElementById("login2faCode")?.focus();
        showToast(res.message || "Enter your 6-digit 2FA code or backup code", "info");
        return;
      }

      showToast(
        res.suspiciousDeviceDetected
          ? `Signed in as ${res.user.name} (new device alert sent)`
          : `Signed in as ${res.user.name}`,
        "success"
      );
      await onAuthChanged(res.user.userId);
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
      if (err.data?.requiresTwoFactor) {
        const group = document.getElementById("login2faGroup");
        if (group) group.hidden = false;
      }
      showToast(err.message, "error");
    }
  });

  document.getElementById("registerForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const res = await api.register({
        name: document.getElementById("regName").value.trim(),
        email: document.getElementById("regEmail").value.trim(),
        password: document.getElementById("regPassword").value
      });
      showToast("Account registered! Session started.", "success");
      await onAuthChanged(res.user.userId);
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    await api.logout();
    pendingTotpSetup = null;
    latestBackupCodes = [];
    latestRawApiKey = null;
    showToast("Signed out", "info");
    await renderAuthBody({ onAuthChanged });
  });

  for (const btn of authModalBody.querySelectorAll("[data-oauth-provider]")) {
    btn.addEventListener("click", async () => {
      const provider = btn.dataset.oauthProvider;
      try {
        const data = await api.startOAuth(provider);
        if (data?.url) {
          window.location.href = data.url;
        }
      } catch (err) {
        showToast(err.message, "info");
      }
    });
  }

  document.getElementById("setupTotpBtn")?.addEventListener("click", async () => {
    try {
      pendingTotpSetup = await api.setupTotp(effectiveUserId);
      latestBackupCodes = [];
      showToast("QR code ready — enter the 6-digit code from your authenticator app", "info");
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("verifyTotpForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const code = document.getElementById("verifyTotpInput").value.trim();
      const res = await api.verifyTotp({ userId: effectiveUserId, code });
      pendingTotpSetup = null;
      latestBackupCodes = res.backupCodes || [];
      showToast("2FA enabled! Save your single-use backup codes.", "success");
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("disableTotpForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const code = document.getElementById("disableTotpInput").value.trim();
      await api.disableTotp({ userId: effectiveUserId, code });
      latestBackupCodes = [];
      showToast("Two-factor authentication disabled", "info");
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("registerPasskeyBtn")?.addEventListener("click", async () => {
    try {
      const optRes = await api.passkeyRegisterOptions(effectiveUserId);
      if (!optRes.available || !optRes.options) {
        showToast(optRes.message || "Install @simplewebauthn/server to enable Passkeys", "info");
        return;
      }
      if (!navigator.credentials || typeof navigator.credentials.create !== "function") {
        showToast("Browser WebAuthn API is not available in this context", "error");
        return;
      }
      const pubKey = {
        ...optRes.options,
        challenge: base64UrlToBuffer(optRes.options.challenge),
        user: {
          ...optRes.options.user,
          id: base64UrlToBuffer(optRes.options.user.id)
        }
      };
      const cred = await navigator.credentials.create({ publicKey: pubKey });
      if (!cred) return;
      await api.passkeyRegisterVerify({
        userId: effectiveUserId,
        deviceLabel: navigator.platform || "Passkey Device",
        response: {
          id: cred.id,
          rawId: bufferToBase64Url(cred.rawId),
          type: cred.type,
          response: {
            clientDataJSON: bufferToBase64Url(cred.response.clientDataJSON),
            attestationObject: bufferToBase64Url(cred.response.attestationObject)
          }
        }
      });
      showToast("Passkey registered!", "success");
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("passkeyLoginBtn")?.addEventListener("click", async () => {
    const email = document.getElementById("loginEmail")?.value.trim() || "";
    if (!email) {
      showToast("Enter your email first to sign in with a Passkey", "info");
      return;
    }
    try {
      const optRes = await api.passkeyLoginOptions(email);
      if (!optRes.available || !optRes.options) {
        showToast(optRes.message || "Passkeys are not enabled on this server", "info");
        return;
      }
      if (!navigator.credentials || typeof navigator.credentials.get !== "function") {
        showToast("Browser WebAuthn API is not available in this context", "error");
        return;
      }
      const pubKey = {
        ...optRes.options,
        challenge: base64UrlToBuffer(optRes.options.challenge),
        allowCredentials: (optRes.options.allowCredentials || []).map(c => ({
          ...c,
          id: base64UrlToBuffer(c.id)
        }))
      };
      const assertion = await navigator.credentials.get({ publicKey: pubKey });
      if (!assertion) return;
      const res = await api.passkeyLoginVerify({
        email,
        response: {
          id: assertion.id,
          rawId: bufferToBase64Url(assertion.rawId),
          type: assertion.type,
          response: {
            clientDataJSON: bufferToBase64Url(assertion.response.clientDataJSON),
            authenticatorData: bufferToBase64Url(assertion.response.authenticatorData),
            signature: bufferToBase64Url(assertion.response.signature),
            userHandle: assertion.response.userHandle
              ? bufferToBase64Url(assertion.response.userHandle)
              : null
          }
        }
      });
      showToast(`Signed in with Passkey as ${res.user.name}`, "success");
      await onAuthChanged(res.user.userId);
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("createApiKeyForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const scopes = [];
      if (document.getElementById("apiKeyScopeRead")?.checked) scopes.push("read");
      if (document.getElementById("apiKeyScopeWrite")?.checked) scopes.push("write");
      const created = await api.createApiKey({
        userId: effectiveUserId,
        name: document.getElementById("apiKeyNameInput").value.trim(),
        plan: document.getElementById("apiKeyPlanSelect")?.value || "free",
        scopes: scopes.length ? scopes : ["read"],
        rateLimitPerMinute: Number(document.getElementById("apiKeyRateInput").value) || 60
      });
      latestRawApiKey = created.apiKey;
      showToast("Personal API key created — copy it now!", "success");
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  for (const btn of authModalBody.querySelectorAll("[data-revoke-apikey]")) {
    btn.addEventListener("click", async () => {
      try {
        await api.revokeApiKey(btn.dataset.revokeApikey, effectiveUserId);
        showToast("API key revoked", "info");
        await renderAuthBody({ onAuthChanged });
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  for (const btn of authModalBody.querySelectorAll("[data-revoke-device]")) {
    btn.addEventListener("click", async () => {
      try {
        await api.revokeTrustedDevice(btn.dataset.revokeDevice, effectiveUserId);
        showToast("Trusted device removed", "info");
        await renderAuthBody({ onAuthChanged });
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  document.getElementById("exportGdprBtn")?.addEventListener("click", async () => {
    if (!effectiveUserId) return;
    const data = await api.exportUserData(effectiveUserId);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ainewshub-export-${effectiveUserId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("GDPR JSON export downloaded", "success");
  });

  document.getElementById("deleteGdprBtn")?.addEventListener("click", async () => {
    if (!effectiveUserId) return;
    if (appState.users.length <= 1) {
      showToast("Keep at least one reader profile in the demo workspace", "error");
      return;
    }
    await api.deleteAccount(effectiveUserId);
    showToast("Reader account and history deleted", "info");
    authModal.close();
    await onAuthChanged("");
  });

  for (const btn of authModalBody.querySelectorAll("[data-revoke-session]")) {
    btn.addEventListener("click", async () => {
      await api.revokeSession(btn.dataset.revokeSession);
      showToast("Session revoked", "info");
      await renderAuthBody({ onAuthChanged });
    });
  }
}

export function initAuthModal({ onAuthChanged }) {
  document.getElementById("authAccountBtn")?.addEventListener("click", async () => {
    pendingTotpSetup = null;
    latestRawApiKey = null;
    await renderAuthBody({ onAuthChanged });
    if (!authModal.open) authModal.showModal();
  });
}
