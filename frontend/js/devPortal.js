import { api } from "./api.js";
import { escapeHtml, formatDate } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";

const devModal = document.getElementById("devPortalModal");
const devBody = document.getElementById("devPortalBody");

let latestWebhookSecret = "";
let latestDevApiKey = "";
let activeDeliveries = null;
let latestNewsletterPreview = null;

async function renderDevPortal() {
  if (!devBody) return;
  const userId = appState.authUser?.userId || appState.currentUserId;
  const isStaff = ["admin", "editor"].includes(appState.currentUser?.role || appState.authUser?.role || "");
  const origin = window.location.origin;

  const [usage, hookRes, tplRes] = await Promise.all([
    userId ? api.getDeveloperUsage(userId).catch(() => null) : Promise.resolve(null),
    userId ? api.listWebhooks(userId).catch(() => ({ webhooks: [] })) : Promise.resolve({ webhooks: [] }),
    isStaff ? api.listNewsletterTemplates(userId).catch(() => ({ templates: [] })) : Promise.resolve({ templates: [] })
  ]);

  const keys = usage?.keys || [];
  const webhooks = hookRes?.webhooks || [];
  const templates = tplRes?.templates || [];
  const plans = usage?.plans || {
    free: { rateLimitPerMinute: 60, dailyQuota: 1000 },
    pro: { rateLimitPerMinute: 600, dailyQuota: 50000 }
  };

  const shadowSnippet = `<div class="ainewshub-widget" data-mode="latest" data-theme="light" data-limit="5"></div>\n<script src="${origin}/widget/ainewshub-widget.js" defer></script>`;
  const iframeSnippet = `<iframe src="${origin}/widget/embed.html?mode=trending&theme=light&limit=5" width="360" height="420" title="AI NewsHub Trending" loading="lazy"></iframe>`;

  devBody.innerHTML = `
    <div class="breakdown-box">
      <div class="section-header-row">
        <div>
          <h3>OpenAPI 3.1 Docs &amp; SDK</h3>
          <p class="muted">Self-hosted CSP-safe Swagger Explorer, downloadable OpenAPI 3.1 JSON, JS SDK (<code>sdk/ainewshub.js</code>) &amp; curl/Python snippets.</p>
        </div>
        <div class="card-actions">
          <a href="/api/docs" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary">Open Swagger UI (/api/docs)</a>
          <a href="/api/docs/openapi.json" download="openapi.json" class="btn btn-sm btn-secondary">Download openapi.json</a>
        </div>
      </div>
    </div>

    <div class="breakdown-box">
      <h3>Public API Tier &amp; Usage Dashboard</h3>
      <div class="kpi-grid">
        <div class="kpi-tile"><span class="muted">Free Tier</span><strong>${escapeHtml(plans.free.rateLimitPerMinute)}/min &bull; ${escapeHtml(plans.free.dailyQuota)}/day</strong></div>
        <div class="kpi-tile"><span class="muted">Pro Tier</span><strong>${escapeHtml(plans.pro.rateLimitPerMinute)}/min &bull; ${escapeHtml(plans.pro.dailyQuota)}/day</strong></div>
        <div class="kpi-tile"><span class="muted">Today's API Calls</span><strong>${escapeHtml(usage?.todayRequests || 0)}</strong></div>
        <div class="kpi-tile"><span class="muted">Lifetime Calls</span><strong>${escapeHtml(usage?.totalRequests || 0)}</strong></div>
      </div>

      <form id="devApiKeyForm" class="audit-filter-bar">
        <label for="devKeyName" class="visually-hidden">API key name</label>
        <input type="text" id="devKeyName" placeholder="App / Integration name" required minlength="2">
        <label for="devKeyPlan" class="visually-hidden">API usage plan</label>
        <select id="devKeyPlan" aria-label="API usage plan">
          <option value="free">Free Plan (60/min, 1k/day)</option>
          <option value="pro">Pro Plan (600/min, 50k/day)</option>
        </select>
        <button type="submit" class="btn btn-sm btn-primary">Generate Read-Only Key</button>
      </form>

      ${latestDevApiKey
        ? `<div class="api-key-reveal"><strong>New API Key (shown once &mdash; send via <code>X-API-Key</code>):</strong><code class="telegram-cmd">${escapeHtml(latestDevApiKey)}</code></div>`
        : ""}

      ${keys.length
        ? `<div class="table-wrapper" tabindex="0" role="region" aria-label="API key usage table">
            <table class="data-table">
              <thead><tr><th scope="col">Key</th><th scope="col">Plan</th><th scope="col">Today / Daily Quota</th><th scope="col">Total</th><th scope="col">Last Endpoint</th></tr></thead>
              <tbody>
                ${keys
                  .map(
                    k => `
                    <tr>
                      <td><strong>${escapeHtml(k.name)}</strong><div class="news-meta"><code>${escapeHtml(k.prefix)}...</code> (${escapeHtml((k.scopes || []).join(", "))})</div></td>
                      <td><span class="lang-badge">${escapeHtml(String(k.plan || "free").toUpperCase())}</span></td>
                      <td>${escapeHtml(k.todayRequests)} / ${escapeHtml(k.dailyQuota)}</td>
                      <td>${escapeHtml(k.totalRequests)}</td>
                      <td><code>${escapeHtml(k.lastEndpoint || "-")}</code></td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>`
        : `<p class="muted">No API keys yet. Create one above to test <code>X-RateLimit-*</code> headers.</p>`}
    </div>

    <div class="breakdown-box">
      <h3>HMAC-Signed HTTPS Webhooks (${escapeHtml(webhooks.length)})</h3>
      <form id="devWebhookForm" class="audit-filter-bar">
        <label for="whName" class="visually-hidden">Webhook name</label>
        <input type="text" id="whName" placeholder="Webhook label" required minlength="2">
        <label for="whUrl" class="visually-hidden">HTTPS Endpoint URL</label>
        <input type="url" id="whUrl" placeholder="https://hooks.example.com/ainewshub" required>
        <div class="scope-checkbox-row">
          <label><input type="checkbox" id="whEvBreaking" checked> article.breaking</label>
          <label><input type="checkbox" id="whEvCluster"> cluster.updated</label>
          <label><input type="checkbox" id="whEvDigest"> digest.ready</label>
        </div>
        <button type="submit" class="btn btn-sm btn-primary">Register Webhook</button>
      </form>

      ${latestWebhookSecret
        ? `<div class="api-key-reveal"><strong>Webhook HMAC-SHA256 Signing Secret (shown once):</strong><code class="telegram-cmd">${escapeHtml(latestWebhookSecret)}</code></div>`
        : ""}

      ${webhooks.length
        ? `<ul class="timeline-list">${webhooks
            .map(
              w => `
              <li class="timeline-item">
                <div>
                  <strong>${escapeHtml(w.name)}</strong> &mdash; <code>${escapeHtml(w.url)}</code>
                  <div class="news-meta">Events: ${escapeHtml((w.events || []).join(", "))} &bull; Failures: ${escapeHtml(w.consecutiveFailures || 0)}</div>
                </div>
                <div class="card-actions">
                  <button type="button" class="btn btn-sm btn-secondary" data-dev-action="test-webhook" data-webhook-id="${escapeHtml(w.webhookId)}">Send Test</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-dev-action="view-deliveries" data-webhook-id="${escapeHtml(w.webhookId)}">Deliveries</button>
                  <button type="button" class="btn btn-sm btn-danger" data-dev-action="delete-webhook" data-webhook-id="${escapeHtml(w.webhookId)}">Delete</button>
                </div>
              </li>`
            )
            .join("")}</ul>`
        : `<p class="muted">No webhooks registered. All endpoints enforce HTTPS + SSRF validation.</p>`}

      ${activeDeliveries
        ? `<div class="telegram-link-box">
            <strong>Recent Deliveries (${escapeHtml(activeDeliveries.webhookId)}):</strong>
            ${activeDeliveries.deliveries.length
              ? `<ul class="timeline-list">${activeDeliveries.deliveries
                  .slice(0, 6)
                  .map(
                    d => `<li class="timeline-item"><span>${escapeHtml(d.event)} &bull; <strong>${escapeHtml(d.status)}</strong> (HTTP ${escapeHtml(d.statusCode)}, ${escapeHtml(d.attempts)} try, ${escapeHtml(d.durationMs)}ms)</span><span class="news-meta">${escapeHtml(d.error || formatDate(d.createdAt))}</span></li>`
                  )
                  .join("")}</ul>`
              : `<p class="muted">No deliveries logged yet.</p>`}
          </div>`
        : ""}
    </div>

    <div class="breakdown-box">
      <h3>Output Feeds (RSS 2.0, Atom 1.0 &amp; JSON Feed 1.1) &amp; Embeddable Widgets</h3>
      <div class="card-actions">
        <a href="/api/v1/feeds/latest.rss" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">Latest RSS 2.0</a>
        <a href="/api/v1/feeds/latest.atom" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">Latest Atom 1.0</a>
        <a href="/api/v1/feeds/latest.json" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">Latest JSON Feed 1.1</a>
        <a href="/api/v1/feeds/topic/Technology.rss" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost">Topic: Technology (RSS)</a>
        <a href="/api/v1/feeds/entity/Bengaluru.atom" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost">Entity: Bengaluru (Atom)</a>
      </div>
      <div class="form-row-2">
        <div>
          <p class="news-meta"><strong>Shadow DOM Script Snippet:</strong></p>
          <code class="telegram-cmd">${escapeHtml(shadowSnippet)}</code>
        </div>
        <div>
          <p class="news-meta"><strong>CSP-Safe Iframe Snippet:</strong></p>
          <code class="telegram-cmd">${escapeHtml(iframeSnippet)}</code>
        </div>
      </div>
    </div>

    <div class="breakdown-box">
      <h3>Topic Newsletter Subscription (Double Opt-In)</h3>
      <form id="devNewsletterSubForm" class="audit-filter-bar">
        <label for="nlSubEmail" class="visually-hidden">Newsletter email</label>
        <input type="email" id="nlSubEmail" placeholder="reader@example.com" value="${escapeHtml(appState.currentUser?.email || "")}" required>
        <label for="nlSubTopics" class="visually-hidden">Newsletter topics</label>
        <input type="text" id="nlSubTopics" placeholder="Technology, AI, Science" value="Technology, AI">
        <label><input type="checkbox" id="nlSubTracking"> Opt in to open/click analytics</label>
        <button type="submit" class="btn btn-sm btn-primary">Subscribe</button>
      </form>
      <p class="news-meta">Privacy-first: open &amp; click tracking is strictly disabled unless you check the opt-in box above.</p>

      ${isStaff
        ? `<div class="telegram-link-box">
            <h4>Admin Newsletter Template Editor (${escapeHtml(templates.length)})</h4>
            <form id="adminNewsletterTplForm" class="stack-form">
              <div class="form-row-2">
                <input type="text" id="nlTplName" placeholder="Template Name" value="${escapeHtml(templates[0]?.name || "Weekly AI Briefing")}" required>
                <input type="text" id="nlTplSubject" placeholder="Email Subject" value="${escapeHtml(templates[0]?.subject || "AI NewsHub Weekly Briefing")}" required>
              </div>
              <input type="text" id="nlTplTopics" placeholder="Topics (comma-separated)" value="${escapeHtml((templates[0]?.topics || ["Technology", "AI"]).join(", "))}">
              <textarea id="nlTplIntro" rows="2" placeholder="Introductory message">${escapeHtml(templates[0]?.introText || "Top AI-verified stories for your topics.")}</textarea>
              <div class="card-actions">
                <button type="submit" class="btn btn-sm btn-primary">Save Template</button>
                ${templates[0]
                  ? `<button type="button" class="btn btn-sm btn-secondary" data-dev-action="preview-newsletter" data-template-id="${escapeHtml(templates[0].templateId)}">Preview HTML</button>
                     <button type="button" class="btn btn-sm btn-ghost" data-dev-action="send-newsletter" data-template-id="${escapeHtml(templates[0].templateId)}">Send Campaign</button>`
                  : ""}
              </div>
            </form>
            ${latestNewsletterPreview
              ? `<p class="news-meta">Preview ready: <strong>${escapeHtml(latestNewsletterPreview.subject)}</strong> (${escapeHtml(latestNewsletterPreview.articleCount)} stories)</p>`
              : ""}
          </div>`
        : ""}
    </div>
  `;

  document.getElementById("devApiKeyForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const created = await api.createApiKey({
        userId,
        name: document.getElementById("devKeyName").value.trim(),
        plan: document.getElementById("devKeyPlan").value,
        scopes: ["read"]
      });
      latestDevApiKey = created.apiKey;
      showToast(`Created ${created.plan.toUpperCase()} API key`, "success");
      await renderDevPortal();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("devWebhookForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const events = [];
      if (document.getElementById("whEvBreaking")?.checked) events.push("article.breaking");
      if (document.getElementById("whEvCluster")?.checked) events.push("cluster.updated");
      if (document.getElementById("whEvDigest")?.checked) events.push("digest.ready");
      const created = await api.createWebhook({
        userId,
        name: document.getElementById("whName").value.trim(),
        url: document.getElementById("whUrl").value.trim(),
        events: events.length ? events : ["article.breaking"]
      });
      latestWebhookSecret = created.secret;
      showToast("Webhook registered! Copy your signing secret.", "success");
      await renderDevPortal();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("devNewsletterSubForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const topics = document
        .getElementById("nlSubTopics")
        .value.split(",")
        .map(s => s.trim())
        .filter(Boolean);
      await api.subscribeNewsletter({
        userId,
        email: document.getElementById("nlSubEmail").value.trim(),
        topics,
        trackingOptIn: Boolean(document.getElementById("nlSubTracking")?.checked)
      });
      showToast("Confirmation email sent (double opt-in)!", "success");
      await renderDevPortal();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("adminNewsletterTplForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const topics = document
        .getElementById("nlTplTopics")
        .value.split(",")
        .map(s => s.trim())
        .filter(Boolean);
      await api.saveNewsletterTemplate(
        {
          templateId: templates[0]?.templateId || "",
          name: document.getElementById("nlTplName").value.trim(),
          subject: document.getElementById("nlTplSubject").value.trim(),
          introText: document.getElementById("nlTplIntro").value.trim(),
          topics
        },
        userId
      );
      showToast("Newsletter template saved", "success");
      await renderDevPortal();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  for (const btn of devBody.querySelectorAll("[data-dev-action]")) {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.devAction;
      const whId = btn.dataset.webhookId;
      const tplId = btn.dataset.templateId;
      try {
        if (act === "test-webhook" && whId) {
          const res = await api.testWebhook(whId, userId);
          showToast(`Webhook test: ${res.delivery?.status || "sent"}`, "info");
          activeDeliveries = {
            webhookId: whId,
            deliveries: (await api.listWebhookDeliveries(whId, userId)).deliveries || []
          };
          await renderDevPortal();
        } else if (act === "view-deliveries" && whId) {
          const res = await api.listWebhookDeliveries(whId, userId);
          activeDeliveries = { webhookId: whId, deliveries: res.deliveries || [] };
          await renderDevPortal();
        } else if (act === "delete-webhook" && whId) {
          await api.deleteWebhook(whId, userId);
          showToast("Webhook deleted", "info");
          activeDeliveries = null;
          await renderDevPortal();
        } else if (act === "preview-newsletter" && tplId) {
          latestNewsletterPreview = await api.previewNewsletterTemplate(tplId, userId);
          showToast(`Preview loaded (${latestNewsletterPreview.articleCount} articles)`, "info");
          await renderDevPortal();
        } else if (act === "send-newsletter" && tplId) {
          const res = await api.sendNewsletterCampaign(tplId, userId);
          showToast(`Campaign sent to ${res.sentCount} confirmed subscriber(s)`, "success");
          await renderDevPortal();
        }
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }
}

export async function openDevPortalModal() {
  latestWebhookSecret = "";
  latestDevApiKey = "";
  activeDeliveries = null;
  await renderDevPortal();
  if (devModal && !devModal.open) {
    devModal.showModal();
  }
}
