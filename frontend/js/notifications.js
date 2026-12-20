import { api } from "./api.js";
import { escapeHtml, formatDate } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";

const CHANNELS = [
  { key: "inApp", label: "In-App" },
  { key: "push", label: "Web Push" },
  { key: "email", label: "Email" },
  { key: "telegram", label: "Telegram" }
];

const CATEGORIES = [
  { key: "breaking", label: "Breaking Alerts" },
  { key: "digest", label: "Daily Digest" },
  { key: "replies", label: "Comment Replies" },
  { key: "followed", label: "Followed Sources & Topics" }
];

const TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Australia/Sydney"
];

let centerFilter = "all";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function getOrCreateDeviceId() {
  const key = "ai-newshub-device-id";
  try {
    let id = localStorage.getItem(key);
    if (!id) {
      id = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return `web-${Date.now().toString(36)}`;
  }
}

function buildHourOptions(selected) {
  const opts = [];
  for (let h = 0; h < 24; h++) {
    const label = `${String(h).padStart(2, "0")}:00`;
    opts.push(`<option value="${h}"${Number(selected) === h ? " selected" : ""}>${label}</option>`);
  }
  return opts.join("");
}

/**
 * Load and render the full Multi-Channel Notification Settings page in #notificationSettingsContainer.
 */
export async function loadNotificationSettings() {
  const container = document.getElementById("notificationSettingsContainer");
  const userId = appState.currentUserId;
  if (!container || !userId) return;

  container.innerHTML = `<article class="surface-card full-span"><p class="muted">Loading notification settings...</p></article>`;

  try {
    const data = await api.getNotificationPreferences(userId);
    const prefs = data.preferences;
    const status = data.channelsStatus || {};
    const subs = Array.isArray(data.subscriptions) ? data.subscriptions : [];
    const deliveries = Array.isArray(data.recentDeliveries) ? data.recentDeliveries : [];

    const matrixRows = CATEGORIES.map(cat => {
      const cells = CHANNELS.map(ch => {
        const checked = Boolean(prefs.channels?.[ch.key]?.[cat.key]);
        return `
          <td class="notif-matrix-cell">
            <input
              type="checkbox"
              name="matrix_${escapeHtml(ch.key)}_${escapeHtml(cat.key)}"
              data-channel="${escapeHtml(ch.key)}"
              data-category="${escapeHtml(cat.key)}"
              aria-label="${escapeHtml(ch.label)} for ${escapeHtml(cat.label)}"
              ${checked ? "checked" : ""}
            >
          </td>
        `;
      }).join("");
      return `<tr><th scope="row">${escapeHtml(cat.label)}</th>${cells}</tr>`;
    }).join("");

    const tzOptions = TIMEZONES.map(
      tz => `<option value="${escapeHtml(tz)}"${prefs.quietHours?.timezone === tz ? " selected" : ""}>${escapeHtml(tz)}</option>`
    ).join("");

    const devicesHtml = subs.length
      ? `<ul class="timeline-list">${subs
          .map(
            sub => `
            <li class="timeline-item device-row">
              <div>
                <strong>${escapeHtml(sub.deviceLabel || "Web Browser")}</strong>
                <div class="news-meta">Device ID: ${escapeHtml(sub.deviceId)} &bull; Added ${escapeHtml(formatDate(sub.createdAt))}</div>
              </div>
              <button type="button" class="btn btn-sm btn-danger" data-unsub-endpoint="${escapeHtml(sub.endpoint)}">Remove</button>
            </li>
          `
          )
          .join("")}</ul>`
      : `<p class="muted">No Web Push devices registered yet for this profile.</p>`;

    const tgStatus = status.telegram || {};
    const deliveriesHtml = deliveries.length
      ? `<ul class="timeline-list">${deliveries
          .map(
            d => `
            <li class="timeline-item">
              <div>
                <strong>${escapeHtml(d.channel.toUpperCase())}</strong> &bull; ${escapeHtml(d.category)}
                <div class="news-meta">Status: ${escapeHtml(d.status)} &bull; Attempts: ${escapeHtml(d.attempts)} &bull; ${escapeHtml(formatDate(d.sentAt || d.createdAt))}</div>
              </div>
            </li>
          `
          )
          .join("")}</ul>`
      : `<p class="muted">No multi-channel deliveries logged yet.</p>`;

    container.innerHTML = `
      <article class="surface-card full-span">
        <h3>Channel &times; Category Matrix &amp; Quiet Hours</h3>
        <form id="notifPrefsForm" class="stack-form">
          <div class="table-wrapper">
            <table class="data-table notif-matrix-table">
              <thead>
                <tr>
                  <th scope="col">Notification Type</th>
                  ${CHANNELS.map(ch => `<th scope="col" class="notif-matrix-cell">${escapeHtml(ch.label)}</th>`).join("")}
                </tr>
              </thead>
              <tbody>
                ${matrixRows}
              </tbody>
            </table>
          </div>

          <div class="form-row-2">
            <div class="form-field">
              <label class="checkbox-inline">
                <input type="checkbox" id="quietHoursEnabled" ${prefs.quietHours?.enabled ? "checked" : ""}>
                <span>Enable Quiet Hours (pauses Push, Email &amp; Telegram)</span>
              </label>
              <div class="form-row-2">
                <div>
                  <label for="quietStartHour">Start Hour</label>
                  <select id="quietStartHour">${buildHourOptions(prefs.quietHours?.startHour ?? 22)}</select>
                </div>
                <div>
                  <label for="quietEndHour">End Hour</label>
                  <select id="quietEndHour">${buildHourOptions(prefs.quietHours?.endHour ?? 7)}</select>
                </div>
              </div>
            </div>

            <div class="form-field">
              <label for="quietTimezone">Timezone</label>
              <select id="quietTimezone">${tzOptions}</select>
              <label for="notifMaxPerDay">Max External Notifications / Day</label>
              <input type="number" id="notifMaxPerDay" min="1" max="100" value="${escapeHtml(prefs.maxPerDay || 10)}">
            </div>
          </div>

          <div class="card-actions">
            <button type="submit" class="btn btn-primary">Save Notification Settings</button>
            <button type="button" id="sendTestNotifBtn" class="btn btn-secondary">Send Test Alert</button>
            <button type="button" id="sendDigestNowBtn" class="btn btn-secondary">Send Digest Now</button>
          </div>
        </form>
      </article>

      <article class="surface-card">
        <h3>Web Push (VAPID) Devices</h3>
        <p class="news-meta">
          VAPID Status: <strong>${status.webPush?.configured ? "Configured" : "Offline / Dev Fallback"}</strong>
        </p>
        <div class="card-actions">
          <button type="button" id="enableWebPushBtn" class="btn btn-sm btn-primary">Enable Push on This Device</button>
          <button type="button" id="disableWebPushBtn" class="btn btn-sm btn-secondary">Unsubscribe This Device</button>
        </div>
        <div class="related-section">${devicesHtml}</div>
      </article>

      <article class="surface-card">
        <h3>Telegram Bot &amp; Email Transport</h3>
        <p class="news-meta">
          Email Transport: <strong>${escapeHtml(status.email?.mode || "console")}</strong> (${escapeHtml(data.email || "no email")})
        </p>
        <p class="news-meta">
          Telegram Bot (@${escapeHtml(tgStatus.botUsername || "AINewsHubBot")}):
          <strong>${tgStatus.linked ? `Linked${tgStatus.username ? ` (@${escapeHtml(tgStatus.username)})` : ""}` : "Not Linked"}</strong>
        </p>
        <div class="card-actions">
          <button type="button" id="generateTgLinkBtn" class="btn btn-sm btn-primary">Generate /start Link Command</button>
          ${tgStatus.linked ? `<button type="button" id="unlinkTgBtn" class="btn btn-sm btn-danger">Unlink Telegram</button>` : ""}
        </div>
        <div id="telegramLinkBox" class="telegram-link-box" hidden></div>
        <p class="news-meta">Bot commands: <code>/start &lt;token&gt;</code>, <code>/digest</code>, <code>/search &lt;query&gt;</code></p>
      </article>

      <article class="surface-card full-span">
        <h3>Recent Multi-Channel Deliveries &amp; Retry Audit</h3>
        ${deliveriesHtml}
      </article>
    `;

    // Wire save preferences
    container.querySelector("#notifPrefsForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const channelsPayload = {};
      for (const ch of CHANNELS) {
        channelsPayload[ch.key] = {};
        for (const cat of CATEGORIES) {
          const cb = container.querySelector(`input[data-channel="${ch.key}"][data-category="${cat.key}"]`);
          channelsPayload[ch.key][cat.key] = Boolean(cb?.checked);
        }
      }
      const payload = {
        channels: channelsPayload,
        quietHours: {
          enabled: Boolean(container.querySelector("#quietHoursEnabled")?.checked),
          startHour: Number(container.querySelector("#quietStartHour")?.value || 22),
          endHour: Number(container.querySelector("#quietEndHour")?.value || 7),
          timezone: container.querySelector("#quietTimezone")?.value || "Asia/Kolkata"
        },
        maxPerDay: Number(container.querySelector("#notifMaxPerDay")?.value || 10)
      };

      try {
        await api.updateNotificationPreferences(userId, payload);
        showToast("Notification settings saved", "success");
        await loadNotificationSettings();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    // Wire test alert
    container.querySelector("#sendTestNotifBtn")?.addEventListener("click", async () => {
      try {
        const res = await api.sendTestNotification(userId, { bypassQuietHours: true });
        const sentChannels = (res.results || []).filter(r => r.status === "sent").map(r => r.channel);
        showToast(
          sentChannels.length
            ? `Test alert dispatched via: ${sentChannels.join(", ")}`
            : "Test alert processed (no active channels enabled)",
          "success"
        );
        await loadNotificationSettings();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    // Wire send digest now
    container.querySelector("#sendDigestNowBtn")?.addEventListener("click", async () => {
      try {
        const res = await api.sendDigestNotification(userId, { bypassQuietHours: true });
        showToast(`Digest dispatched (${res.articleCount} stories)`, "success");
        await loadNotificationSettings();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    // Wire Web Push subscribe
    container.querySelector("#enableWebPushBtn")?.addEventListener("click", async () => {
      try {
        const deviceId = getOrCreateDeviceId();
        const vapid = await api.getVapidPublicKey();

        if ("serviceWorker" in navigator && "PushManager" in window && vapid.configured && vapid.publicKey) {
          const permission = await Notification.requestPermission();
          if (permission !== "granted") {
            showToast("Browser notification permission was denied", "error");
            return;
          }
          const reg = await navigator.serviceWorker.ready;
          const sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapid.publicKey)
          });
          await api.subscribePush({
            userId,
            deviceId,
            deviceLabel: navigator.platform || "Web Browser",
            subscription: sub.toJSON()
          });
          showToast("Web Push subscribed for this device", "success");
        } else {
          // Graceful dev/local device registration when VAPID keys or PushManager aren't active
          await api.subscribePush({
            userId,
            deviceId,
            deviceLabel: `${navigator.platform || "Web Browser"} (Local Dev)`,
            subscription: {
              endpoint: `https://push.ainewshub.local/devices/${encodeURIComponent(deviceId)}`,
              keys: { p256dh: "dev-local-p256dh-key", auth: "dev-local-auth-secret" }
            }
          });
          showToast("Registered device in local dev push mode (configure VAPID keys for live browser push)", "info");
        }
        await loadNotificationSettings();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    // Wire Web Push unsubscribe current device
    container.querySelector("#disableWebPushBtn")?.addEventListener("click", async () => {
      try {
        const deviceId = getOrCreateDeviceId();
        let endpoint = "";
        if ("serviceWorker" in navigator && "PushManager" in window) {
          const reg = await navigator.serviceWorker.ready.catch(() => null);
          const sub = await reg?.pushManager?.getSubscription().catch(() => null);
          if (sub) {
            endpoint = sub.endpoint;
            await sub.unsubscribe().catch(() => {});
          }
        }
        await api.unsubscribePush({ userId, endpoint, deviceId });
        showToast("Unsubscribed this device from Web Push", "info");
        await loadNotificationSettings();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    // Wire per-device remove buttons
    for (const btn of container.querySelectorAll("[data-unsub-endpoint]")) {
      btn.addEventListener("click", async () => {
        try {
          await api.unsubscribePush({ userId, endpoint: btn.dataset.unsubEndpoint });
          showToast("Device push subscription removed", "info");
          await loadNotificationSettings();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    }

    // Wire Telegram link token generator
    container.querySelector("#generateTgLinkBtn")?.addEventListener("click", async () => {
      try {
        const res = await api.createTelegramLinkToken(userId);
        const box = container.querySelector("#telegramLinkBox");
        if (box) {
          box.hidden = false;
          box.innerHTML = `
            <p>Send this command to your Telegram bot within ${escapeHtml(res.expiresInMinutes)} minutes:</p>
            <code class="telegram-cmd">${escapeHtml(res.command)}</code>
          `;
        }
        showToast("Generated Telegram link command", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#unlinkTgBtn")?.addEventListener("click", async () => {
      try {
        await api.unlinkTelegram(userId);
        showToast("Telegram account unlinked", "info");
        await loadNotificationSettings();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  } catch (err) {
    container.innerHTML = `<article class="surface-card full-span"><p class="muted">${escapeHtml(err.message)}</p></article>`;
  }
}

/**
 * Render and open the In-App Notification Center modal with All/Unread filters,
 * per-item read/unread toggle, Mark All Read, and shortcut to Notification Settings.
 */
export async function openNotificationCenter({ onInspectNews, onOpenSettings, onUpdated } = {}) {
  const modal = document.getElementById("notificationsModal");
  const listEl = document.getElementById("notificationsList");
  const summaryEl = document.getElementById("notificationsUnreadSummary");
  const filterAllBtn = document.getElementById("notifFilterAllBtn");
  const filterUnreadBtn = document.getElementById("notifFilterUnreadBtn");
  const openSettingsBtn = document.getElementById("openNotifSettingsBtn");
  const userId = appState.currentUserId;

  if (!modal || !listEl || !userId) return;

  const refreshList = async () => {
    const allNotifs = await api.getNotifications(userId).catch(() => []);
    appState.notifications = allNotifs;
    const unreadCount = allNotifs.filter(n => !n.isRead).length;
    const badgeEl = document.getElementById("notifBadge");
    if (badgeEl) badgeEl.textContent = String(unreadCount);
    if (summaryEl) {
      summaryEl.textContent = `${unreadCount} unread of ${allNotifs.length} alert(s)`;
    }

    const visible = centerFilter === "unread" ? allNotifs.filter(n => !n.isRead) : allNotifs;

    if (filterAllBtn && filterUnreadBtn) {
      filterAllBtn.classList.toggle("btn-active", centerFilter === "all");
      filterAllBtn.classList.toggle("btn-secondary", centerFilter !== "all");
      filterUnreadBtn.classList.toggle("btn-active", centerFilter === "unread");
      filterUnreadBtn.classList.toggle("btn-secondary", centerFilter !== "unread");
    }

    listEl.innerHTML = visible.length
      ? `<ul class="timeline-list">${visible
          .map(
            n => `
            <li class="timeline-item ${n.isRead ? "" : "notif-item-unread"}">
              <div>
                <div class="modal-badges">
                  <span class="category-badge">${escapeHtml(n.category || n.type || "system")}</span>
                  ${n.isRead ? `<span class="news-meta">Read</span>` : `<span class="status-pill">Unread</span>`}
                </div>
                <strong>${escapeHtml(n.title)}</strong>
                <div class="news-meta">${escapeHtml(n.message)}</div>
                <div class="news-meta">${escapeHtml(formatDate(n.createdAt))}</div>
              </div>
              <div class="card-actions">
                ${n.newsId ? `<button type="button" class="btn btn-sm btn-secondary" data-notif-news="${escapeHtml(n.newsId)}">Open</button>` : ""}
                <button type="button" class="btn btn-sm btn-ghost" data-toggle-notif-id="${escapeHtml(n.notificationId)}" data-next-read="${String(!n.isRead)}">
                  ${n.isRead ? "Mark Unread" : "Mark Read"}
                </button>
              </div>
            </li>
          `
          )
          .join("")}</ul>`
      : `<p class="muted">${centerFilter === "unread" ? "All caught up — no unread notifications!" : "No notifications yet."}</p>`;

    for (const btn of listEl.querySelectorAll("[data-notif-news]")) {
      btn.addEventListener("click", () => {
        modal.close();
        onInspectNews?.(btn.dataset.notifNews);
      });
    }

    for (const btn of listEl.querySelectorAll("[data-toggle-notif-id]")) {
      btn.addEventListener("click", async () => {
        try {
          const nextRead = btn.dataset.nextRead === "true";
          await api.toggleNotificationRead(userId, btn.dataset.toggleNotifId, nextRead);
          await refreshList();
          await onUpdated?.();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    }
  };

  if (filterAllBtn) {
    filterAllBtn.onclick = () => {
      centerFilter = "all";
      refreshList();
    };
  }
  if (filterUnreadBtn) {
    filterUnreadBtn.onclick = () => {
      centerFilter = "unread";
      refreshList();
    };
  }
  if (openSettingsBtn) {
    openSettingsBtn.onclick = () => {
      modal.close();
      onOpenSettings?.();
    };
  }

  await refreshList();
  if (!modal.open) modal.showModal();
}
