import { escapeHtml, formatDate } from "../sanitize.js";
import { renderAdminSuiteCards } from "./adminSuiteRenderer.js";

export function renderGamificationStrip(container, user) {
  if (!container || !user) return;
  const g = user.gamification || { xp: 0, streakDays: 1, badges: [], totalReadSeconds: 0 };
  const goal = user.preferences?.dailyGoalArticles || 3;
  const badgesHtml = (g.badges || [])
    .map(b => `<span class="chip">${escapeHtml(b)}</span>`)
    .join("");

  container.innerHTML = `
    <span class="status-pill">Streak: ${escapeHtml(g.streakDays)}d</span>
    <span class="status-pill">XP: ${escapeHtml(g.xp)}</span>
    <span class="status-pill">Daily Goal: ${escapeHtml(goal)} articles</span>
    ${badgesHtml}
  `;
}

export function renderDigest(container, digest) {
  if (!container) return;
  if (!digest || !digest.items?.length) {
    container.innerHTML = `<p class="muted">No digest items available yet.</p>`;
    return;
  }

  container.innerHTML = `
    <h3>${escapeHtml(digest.greeting)}</h3>
    <p class="muted">${escapeHtml(digest.articleCount)} top stories &bull; Estimated reading time: ${escapeHtml(digest.estimatedMinutes)} min &bull; Topics: ${escapeHtml((digest.interests || []).join(", "))}</p>
    <ol class="timeline-list">
      ${digest.items
        .map(
          item => `
          <li class="timeline-item">
            <div>
              <strong>${escapeHtml(item.rank)}. ${escapeHtml(item.title)}</strong>
              <p class="news-description">${escapeHtml(item.summaryShort)}</p>
              <div class="news-meta">${escapeHtml(item.source)} &bull; ${escapeHtml(item.category)} &bull; ${escapeHtml(item.credibilityLabel)} &bull; ${escapeHtml(item.readingTimeMinutes)} min</div>
            </div>
            <button type="button" class="btn btn-sm btn-secondary" data-action="preview" data-news-id="${escapeHtml(item.newsId)}">Read</button>
          </li>
        `
        )
        .join("")}
    </ol>
  `;
}

export function renderPublishers(container, publishers = [], currentUserId = "") {
  if (!container) return;
  if (!publishers.length) {
    container.innerHTML = `<p class="muted">No publishers registered.</p>`;
    return;
  }

  container.innerHTML = `
    <ul class="timeline-list">
      ${publishers
        .map(pub => {
          const following = (pub.followers || []).includes(currentUserId);
          const rep = pub.reputation ?? pub.credibilityScore ?? 85;
          const rm = pub.reputationMetrics || {};
          const corrobPct = Math.round((rm.corroborationRate ?? 0.5) * 100);
          return `
            <li class="timeline-item">
              <div>
                <strong>${escapeHtml(pub.name)}</strong>
                <span class="lang-badge">${escapeHtml(String(pub.language || "en").toUpperCase())}</span>
                <span class="trust-badge" data-level="${rep >= 75 ? "Verified" : "Needs Review"}">Reputation ${escapeHtml(rep)}/100</span>
                <div class="news-meta">${escapeHtml(pub.category)} &bull; Accuracy ${escapeHtml(pub.accuracyScore)}% &bull; Corroboration ${escapeHtml(corrobPct)}% &bull; ${escapeHtml((pub.followers || []).length)} followers</div>
              </div>
              <button type="button" class="btn btn-sm ${following ? "btn-active" : "btn-secondary"}" data-action="follow-publisher" data-publisher-id="${escapeHtml(pub.publisherId)}">
                ${following ? "Following" : "Follow"}
              </button>
            </li>
          `;
        })
        .join("")}
    </ul>
  `;
}

export function renderClusters(container, articles = []) {
  if (!container) return;
  const groups = new Map();
  for (const art of articles) {
    const cid = art.clusterId || `CL-${art.newsId}`;
    if (!groups.has(cid)) groups.set(cid, []);
    groups.get(cid).push(art);
  }

  const entries = [...groups.entries()].slice(0, 8);
  if (!entries.length) {
    container.innerHTML = `<p class="muted">No story clusters formed yet.</p>`;
    return;
  }

  container.innerHTML = `
    <ul class="timeline-list">
      ${entries
        .map(
          ([clusterId, list]) => `
          <li class="timeline-item">
            <div>
              <strong>${escapeHtml(list[0].title)}</strong>
              <div class="news-meta">${escapeHtml(list.length)} source(s): ${escapeHtml(list.map(a => a.source).join(", "))}</div>
            </div>
            <button type="button" class="btn btn-sm btn-secondary" data-action="compare-cluster" data-cluster-id="${escapeHtml(clusterId)}">
              Compare &amp; Timeline
            </button>
          </li>
        `
        )
        .join("")}
    </ul>
  `;
}

export function renderComparisonView(container, data) {
  if (!container) return;
  if (!data || !data.differences?.length) {
    container.innerHTML = `<p class="muted">No clustered articles available to compare.</p>`;
    return;
  }

  container.innerHTML = `
    <p class="muted">Comparing <strong>${escapeHtml(data.coverageCount)}</strong> report(s). Shared keywords: ${escapeHtml((data.sharedKeywords || []).join(", ") || "None")}</p>
    <div class="table-wrapper" tabindex="0" role="region" aria-label="Article comparison table">
      <table class="data-table">
        <thead>
          <tr>
            <th scope="col">Publisher</th>
            <th scope="col">Sentiment / Bias</th>
            <th scope="col">Credibility</th>
            <th scope="col">Summary</th>
          </tr>
        </thead>
        <tbody>
          ${data.differences
            .map(
              d => `
              <tr>
                <td><strong>${escapeHtml(d.source)}</strong><div class="news-meta">${escapeHtml(formatDate(d.publishedAt))}</div></td>
                <td>${escapeHtml(d.sentiment)} &bull; ${escapeHtml(d.bias?.label || "Neutral")}</td>
                <td>${escapeHtml(d.credibility?.score || 80)}/100</td>
                <td>${escapeHtml(d.summaryShort)}</td>
              </tr>
            `
            )
            .join("")}
        </tbody>
      </table>
    </div>
    <h3>Story Evolution Timeline</h3>
    <ol class="timeline-list">
      ${(data.timeline || [])
        .map(
          t => `
          <li class="timeline-item">
            <div>
              <strong>Step ${escapeHtml(t.step)}: ${escapeHtml(t.source)}</strong> &mdash; ${escapeHtml(t.title)}
              <div class="news-meta">${escapeHtml(formatDate(t.publishedAt))}</div>
            </div>
          </li>
        `
        )
        .join("")}
    </ol>
  `;
}

export function renderAuditLogRows(logs = []) {
  if (!logs.length) {
    return `<tr><td colspan="6" class="muted">No audit events match the selected filters.</td></tr>`;
  }
  return logs
    .map(
      row => `
      <tr>
        <td>${escapeHtml(formatDate(row.createdAt))}</td>
        <td><strong>${escapeHtml(row.action)}</strong></td>
        <td><span class="trust-badge" data-level="${row.status === "success" ? "Verified" : "Needs Review"}">${escapeHtml(row.status || "success")}</span></td>
        <td>${escapeHtml(row.actorName || row.actorUserId || "anonymous")} (${escapeHtml(row.actorRole || "reader")})</td>
        <td>${escapeHtml(row.targetType ? `${row.targetType}:${row.targetId || ""}` : row.targetId || "-")}</td>
        <td><code>${escapeHtml(row.ip || "-")}</code>${row.diff && Object.keys(row.diff).length ? `<div class="news-meta">${escapeHtml(JSON.stringify(row.diff))}</div>` : ""}</td>
      </tr>
    `
    )
    .join("");
}

export function renderAdminPanel(container, overview, errorMsg = "", actorUserId = "", dateRange = {}) {
  if (!container) return;
  if (errorMsg) {
    container.innerHTML = `<article class="surface-card full-span"><p class="muted">${escapeHtml(errorMsg)} Switch to an Admin/Editor profile (e.g., Venkatesh U101 or Ananya U103) to view platform operations.</p></article>`;
    return;
  }
  if (!overview) {
    container.innerHTML = `<article class="surface-card full-span"><p class="muted">Loading platform operations...</p></article>`;
    return;
  }

  const m = overview.metrics || {};
  const llm = m.llm || {};
  const ab = m.abTesting || {};
  const recEval = overview.recsysEvaluation || null;
  const llmUsage = overview.llmUsage || {};
  const quotaSummary = llmUsage.dailyQuota || {};
  const evalRows = recEval?.models
    ? ["A", "B", "C"]
        .map(arm => recEval.models[arm])
        .filter(Boolean)
        .map(
          row => `
          <tr>
            <td><strong>${escapeHtml(row.label)}</strong></td>
            <td>${escapeHtml(row.precisionAtK)}</td>
            <td>${escapeHtml(row.recallAtK)}</td>
            <td>${escapeHtml(row.ndcgAtK)}</td>
            <td>${escapeHtml(row.coverage)}</td>
            <td>${escapeHtml(row.diversity)}</td>
          </tr>
        `
        )
        .join("")
    : "";
  container.innerHTML = `
    <article class="surface-card">
      <h3>Platform Health &amp; Metrics</h3>
      <ul class="timeline-list">
        <li class="timeline-item"><span>Users / Articles / Publishers</span><strong>${escapeHtml(overview.counts.usersCount)} / ${escapeHtml(overview.counts.newsCount)} / ${escapeHtml(overview.counts.publishersCount)}</strong></li>
        <li class="timeline-item"><span>Uptime &amp; RSS Memory</span><strong>${escapeHtml(m.uptimeSeconds || 0)}s &bull; ${escapeHtml(m.memoryMB || 0)} MB</strong></li>
        <li class="timeline-item"><span>Requests / Avg Latency</span><strong>${escapeHtml(m.totalRequests || 0)} &bull; ${escapeHtml(m.avgLatencyMs || 0)} ms</strong></li>
        <li class="timeline-item"><span>RSS Background Runs</span><strong>${escapeHtml(m.rssScheduler?.runs || 0)}</strong></li>
      </ul>
    </article>

    <article class="surface-card">
      <h3>LLM Usage, Cache &amp; Daily Quota</h3>
      <ul class="timeline-list">
        <li class="timeline-item"><span>Active Provider &amp; Model</span><strong>${escapeHtml(llmUsage.provider || "none")} (${escapeHtml(llmUsage.model || "extractive-local")})</strong></li>
        <li class="timeline-item"><span>Total Calls / Live Provider Calls</span><strong>${escapeHtml(llm.totalCalls || 0)} / ${escapeHtml(llm.providerCalls || 0)}</strong></li>
        <li class="timeline-item"><span>Cache Hits / Stored Entries (${escapeHtml(llmUsage.cacheTtlDays || 7)}d TTL)</span><strong>${escapeHtml(llm.cacheHits || 0)} / ${escapeHtml(llmUsage.cacheEntries || 0)}</strong></li>
        <li class="timeline-item"><span>Fallbacks / Quota Blocked / Injections Stripped</span><strong>${escapeHtml(llm.fallbacks || 0)} / ${escapeHtml(llm.quotaRejected || 0)} / ${escapeHtml(llm.injectionsBlocked || 0)}</strong></li>
        <li class="timeline-item"><span>Today's Quota Usage (${escapeHtml(quotaSummary.date || "UTC")})</span><strong>${escapeHtml(quotaSummary.totalUsedToday || 0)} calls across ${escapeHtml(quotaSummary.activeUsers || 0)} user(s) (cap ${escapeHtml(quotaSummary.dailyLimit || 30)}/user)</strong></li>
      </ul>
    </article>

    <article class="surface-card">
      <h3>Role-Based Access Control (Users)</h3>
      <div class="table-wrapper" tabindex="0" role="region" aria-label="User role management">
        <table class="data-table">
          <thead><tr><th scope="col">Reader</th><th scope="col">Role</th><th scope="col">Action</th></tr></thead>
          <tbody>
            ${(overview.users || [])
              .map(u => {
                const isShadow = Boolean(u.moderation?.shadowBanned);
                return `
                <tr>
                  <td>${escapeHtml(u.name)} (${escapeHtml(u.userId)})${isShadow ? ` <span class="trust-badge" data-level="Needs Review">Shadow-Banned</span>` : ""}</td>
                  <td><strong>${escapeHtml(u.role || "reader")}</strong></td>
                  <td>
                    <button type="button" class="btn btn-sm btn-secondary" data-action="cycle-role" data-user-id="${escapeHtml(u.userId)}" data-current-role="${escapeHtml(u.role || "reader")}">
                      Cycle Role
                    </button>
                    <button type="button" class="btn btn-sm ${isShadow ? "btn-primary" : "btn-ghost"}" data-action="toggle-shadow-ban" data-user-id="${escapeHtml(u.userId)}" data-shadow-banned="${isShadow ? "true" : "false"}">
                      ${isShadow ? "Lift Shadow-Ban" : "Shadow-Ban"}
                    </button>
                  </td>
                </tr>
              `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    </article>

    <article class="surface-card full-span">
      <h3>RecSys Offline Evaluation Harness (Models A vs B vs C${recEval ? ` &bull; k=${escapeHtml(recEval.k)}, ${escapeHtml(recEval.usersEvaluated)} user(s)` : ""})</h3>
      ${evalRows
        ? `<div class="table-wrapper" tabindex="0" role="region" aria-label="Recommendation model evaluation">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Precision@${escapeHtml(recEval.k)}</th>
                  <th scope="col">Recall@${escapeHtml(recEval.k)}</th>
                  <th scope="col">NDCG@${escapeHtml(recEval.k)}</th>
                  <th scope="col">Coverage</th>
                  <th scope="col">Diversity</th>
                </tr>
              </thead>
              <tbody>${evalRows}</tbody>
            </table>
          </div>`
        : `<p class="muted">Not enough logged interactions to run offline evaluation yet.</p>`}
      ${ab.C_embeddingMmr
        ? `<div class="news-meta ab-lift-strip">
            3-Arm Live Experiment &mdash;
            <strong>A</strong>: ${escapeHtml(ab.A_contentBased?.ctrPercent ?? 0)}% CTR (${escapeHtml(ab.A_contentBased?.avgDwellSeconds ?? 0)}s dwell) &bull;
            <strong>B</strong>: ${escapeHtml(ab.B_hybrid?.ctrPercent ?? 0)}% CTR (${escapeHtml(ab.B_hybrid?.avgDwellSeconds ?? 0)}s dwell) &bull;
            <strong>C</strong>: ${escapeHtml(ab.C_embeddingMmr?.ctrPercent ?? 0)}% CTR (${escapeHtml(ab.C_embeddingMmr?.avgDwellSeconds ?? 0)}s dwell) &bull;
            C vs A Lift: <strong>${escapeHtml(ab.lift?.C_vs_A_ctrLiftPct ?? 0)}% CTR</strong>, <strong>${escapeHtml(ab.lift?.C_vs_A_dwellLiftPct ?? 0)}% dwell</strong>
          </div>`
        : ""}
    </article>

    ${renderAdminSuiteCards(overview, actorUserId, dateRange)}

    <article class="surface-card full-span">
      <h3>Reported &amp; Auto-Moderated Comments (${escapeHtml((overview.reportedComments || []).length)})</h3>
      ${(overview.reportedComments || []).length
        ? `<ul class="timeline-list">${overview.reportedComments
            .map(
              c => `
              <li class="timeline-item">
                <div>
                  <strong>${escapeHtml(c.userName)}</strong>: "${escapeHtml(c.body)}"
                  <div class="news-meta">Reason: ${escapeHtml(c.reportReason)} &bull; Status: ${escapeHtml(c.status)}</div>
                </div>
                <div class="card-actions">
                  <button type="button" class="btn btn-sm btn-secondary" data-action="moderate-comment" data-comment-id="${escapeHtml(c.commentId)}" data-decision="approve">Approve</button>
                  <button type="button" class="btn btn-sm btn-danger" data-action="moderate-comment" data-comment-id="${escapeHtml(c.commentId)}" data-decision="hide">Hide</button>
                </div>
              </li>
            `
            )
            .join("")}</ul>`
        : `<p class="muted">No reported comments waiting for moderation.</p>`}
    </article>

    <article class="surface-card full-span">
      <h3>Security Audit Log</h3>
      <div class="audit-filter-bar">
        <label for="auditActionFilter" class="visually-hidden">Filter by audit action</label>
        <select id="auditActionFilter" aria-label="Filter by audit action">
          <option value="">All Actions</option>
          <option value="login_success">Login Success</option>
          <option value="login_failed">Login Failed</option>
          <option value="login_locked">Login Locked</option>
          <option value="suspicious_login">Suspicious Login</option>
          <option value="totp_enabled">2FA Enabled</option>
          <option value="totp_disabled">2FA Disabled</option>
          <option value="oauth_login">OAuth Login</option>
          <option value="role_change">Role Change</option>
          <option value="article_delete">Article Delete</option>
          <option value="factcheck_override">Fact-Check Override</option>
          <option value="api_key_created">API Key Created</option>
          <option value="api_key_revoked">API Key Revoked</option>
        </select>
        <label for="auditStatusFilter" class="visually-hidden">Filter by audit status</label>
        <select id="auditStatusFilter" aria-label="Filter by audit status">
          <option value="">All Statuses</option>
          <option value="success">Success</option>
          <option value="failure">Failure</option>
          <option value="blocked">Blocked</option>
        </select>
        <button type="button" class="btn btn-sm btn-secondary" data-action="filter-audit-logs">Apply Filters</button>
        <a id="auditExportCsvLink" class="btn btn-sm btn-ghost" href="/api/v1/admin/audit-logs/export?actorUserId=${encodeURIComponent(actorUserId || "")}" download="ainewshub-audit-logs.csv">Export CSV</a>
      </div>
      <div class="table-wrapper" tabindex="0" role="region" aria-label="Security audit log table">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Action</th>
              <th scope="col">Status</th>
              <th scope="col">Actor</th>
              <th scope="col">Target</th>
              <th scope="col">IP &amp; Diff</th>
            </tr>
          </thead>
          <tbody id="auditLogsTbody">${renderAuditLogRows(overview.auditLogs || [])}</tbody>
        </table>
      </div>
    </article>
  `;
}
