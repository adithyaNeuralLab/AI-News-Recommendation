import { api } from "./api.js";
import { escapeHtml, formatDate } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";

const authModal = document.getElementById("authModal");
const authModalBody = document.getElementById("authModalBody");

async function renderAuthBody({ onAuthChanged }) {
  if (!authModalBody) return;

  const [meRes, sessions] = await Promise.all([
    api.authMe().catch(() => ({ authenticated: false, user: null })),
    appState.currentUserId
      ? api.listSessions(appState.currentUserId).catch(() => [])
      : Promise.resolve([])
  ]);

  appState.authUser = meRes.user;

  authModalBody.innerHTML = `
    <div class="breakdown-box">
      <strong>Session Status:</strong>
      <span>${meRes.authenticated
        ? `Signed in as ${escapeHtml(meRes.user.name)} (${escapeHtml(meRes.user.role)})`
        : "Using local demo reader switcher (sign in below for password-protected HttpOnly session)."}</span>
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
        <button type="submit" class="btn btn-primary">Sign In</button>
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
      const res = await api.login({
        email: document.getElementById("loginEmail").value.trim(),
        password: document.getElementById("loginPassword").value
      });
      showToast(`Signed in as ${res.user.name}`, "success");
      await onAuthChanged(res.user.userId);
      await renderAuthBody({ onAuthChanged });
    } catch (err) {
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
    showToast("Signed out", "info");
    await renderAuthBody({ onAuthChanged });
  });

  document.getElementById("exportGdprBtn")?.addEventListener("click", async () => {
    if (!appState.currentUserId) return;
    const data = await api.exportUserData(appState.currentUserId);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ainewshub-export-${appState.currentUserId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("GDPR JSON export downloaded", "success");
  });

  document.getElementById("deleteGdprBtn")?.addEventListener("click", async () => {
    if (!appState.currentUserId) return;
    if (appState.users.length <= 1) {
      showToast("Keep at least one reader profile in the demo workspace", "error");
      return;
    }
    await api.deleteAccount(appState.currentUserId);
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
    await renderAuthBody({ onAuthChanged });
    if (!authModal.open) authModal.showModal();
  });
}
