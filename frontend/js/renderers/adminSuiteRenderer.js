import { escapeHtml, formatDate } from "../sanitize.js";

function renderBarChartSvg(items = [], { ariaLabel = "Bar chart", valueSuffix = "", barClass = "chart-bar" } = {}) {
  if (!items.length) {
    return `<p class="muted">No data points available for this date range.</p>`;
  }

  const width = 560;
  const height = 185;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const maxVal = Math.max(1, ...items.map(i => Number(i.value) || 0));
  const step = plotW / items.length;
  const barW = Math.max(8, Math.min(36, Math.floor(step * 0.65)));

  const bars = items
    .map((item, idx) => {
      const val = Number(item.value) || 0;
      const barH = Math.max(2, Math.round((val / maxVal) * plotH));
      const x = Math.round(padLeft + idx * step + (step - barW) / 2);
      const y = Math.round(padTop + plotH - barH);
      const shortLabel = String(item.label || "").slice(-5);
      return `
        <g>
          <rect class="${barClass}" x="${x}" y="${y}" width="${barW}" height="${barH}" rx="4">
            <title>${escapeHtml(item.label)}: ${escapeHtml(val)}${escapeHtml(valueSuffix)}</title>
          </rect>
          <text class="chart-val-label" x="${x + Math.round(barW / 2)}" y="${Math.max(12, y - 4)}" text-anchor="middle">${escapeHtml(val)}${escapeHtml(valueSuffix)}</text>
          <text class="chart-axis-label" x="${x + Math.round(barW / 2)}" y="${height - 10}" text-anchor="middle">${escapeHtml(shortLabel)}</text>
        </g>
      `;
    })
    .join("");

  return `
    <svg class="admin-svg-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(ariaLabel)}">
      <line class="chart-axis-line" x1="${padLeft}" y1="${padTop + plotH}" x2="${width - padRight}" y2="${padTop + plotH}" />
      ${bars}
    </svg>
  `;
}

function renderHorizontalFunnelSvg(stages = []) {
  if (!stages.length) return `<p class="muted">No funnel events in this range.</p>`;
  const width = 560;
  const rowH = 38;
  const height = stages.length * rowH + 16;
  const labelW = 92;
  const maxBarW = 330;
  const maxCount = Math.max(1, ...stages.map(s => Number(s.count) || 0));

  const rows = stages
    .map((stage, idx) => {
      const y = 10 + idx * rowH;
      const count = Number(stage.count) || 0;
      const w = Math.max(6, Math.round((count / maxCount) * maxBarW));
      const barCls = idx === stages.length - 1 ? "chart-bar-accent" : "chart-bar";
      return `
        <g>
          <text class="chart-axis-label" x="4" y="${y + 20}">${escapeHtml(stage.label)}</text>
          <rect class="chart-track" x="${labelW}" y="${y + 6}" width="${maxBarW}" height="20" rx="5" />
          <rect class="${barCls}" x="${labelW}" y="${y + 6}" width="${w}" height="20" rx="5">
            <title>${escapeHtml(stage.label)}: ${escapeHtml(count)} (${escapeHtml(stage.conversionFromStartPct)}% of Views)</title>
          </rect>
          <text class="chart-val-label" x="${labelW + maxBarW + 10}" y="${y + 20}">${escapeHtml(count)} (${escapeHtml(stage.conversionFromStartPct)}%)</text>
        </g>
      `;
    })
    .join("");

  return `
    <svg class="admin-svg-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Engagement conversion funnel from View to Share">
      ${rows}
    </svg>
  `;
}

function renderSparklineSvg(points = [], label = "Reputation trend") {
  const vals = (points || []).map(p => Number(p.score ?? p) || 0);
  if (vals.length < 2) {
    return `<span class="muted">Single point</span>`;
  }
  const w = 92;
  const h = 26;
  const minV = Math.min(...vals, 0);
  const maxV = Math.max(...vals, 100);
  const span = Math.max(1, maxV - minV);
  const coords = vals
    .map((v, i) => {
      const x = Math.round((i / (vals.length - 1)) * (w - 6) + 3);
      const y = Math.round(h - 3 - ((v - minV) / span) * (h - 6));
      return `${x},${y}`;
    })
    .join(" ");
  return `
    <svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeHtml(label)}">
      <polyline class="chart-sparkline" fill="none" points="${coords}" />
    </svg>
  `;
}

export function renderAdminSuiteCards(overview, actorUserId = "", dateRange = {}) {
  const analytics = overview?.analytics || {};
  const au = analytics.activeUsers || { dau: 0, wau: 0, mau: 0, stickinessPct: 0, dailySeries: [] };
  const funnel = analytics.funnel || { stages: [] };
  const segments = analytics.segments || { languageSplit: [], regionSplit: [], sessionLength: {} };
  const sess = segments.sessionLength || { totalSessions: 0, avgSeconds: 0, medianSeconds: 0, p90Seconds: 0 };
  const top = analytics.topContent || { topArticles: [], topPublishers: [], topTopics: [] };
  const cohorts = analytics.cohorts || [];
  const pubQuality = overview?.publisherQuality || [];
  const flags = overview?.featureFlags || [];
  const pendingAppeals = overview?.pendingAppeals || [];
  const takenDown = overview?.takenDownNews || [];
  const recentArticles = overview?.recentArticles || [];
  const scaling = overview?.scaling || {};
  const queueInfo = scaling.queues || { driver: "local-fallback", queues: {} };
  const cacheInfo = scaling.cache || { driver: "memory-lru", lru: {} };
  const busInfo = scaling.eventBus || { mode: "local", connectedClients: 0 };
  const queueRows = Object.values(queueInfo.queues || {});

  const fromVal = dateRange.from || (analytics.range?.from ? analytics.range.from.slice(0, 10) : "");
  const toVal = dateRange.to || (analytics.range?.to ? analytics.range.to.slice(0, 10) : "");

  const dauSeriesItems = (au.dailySeries || []).slice(-14).map(d => ({ label: d.date, value: d.dau }));
  const langItems = (segments.languageSplit || []).map(l => ({
    label: String(l.language || "en").toUpperCase(),
    value: l.count
  }));
  const regionItems = (segments.regionSplit || []).slice(0, 8).map(r => ({
    label: String(r.region || "Other").slice(0, 10),
    value: r.count
  }));

  const exportQs = new URLSearchParams({ actorUserId: actorUserId || "" });
  if (fromVal) exportQs.set("from", fromVal);
  if (toVal) exportQs.set("to", toVal);

  return `
    <article class="surface-card full-span">
      <div class="section-header-row">
        <h3>Executive Analytics Suite (MongoDB Aggregation Pipelines)</h3>
        <div class="audit-filter-bar">
          <label for="analyticsFromDate" class="visually-hidden">From date</label>
          <input type="date" id="analyticsFromDate" value="${escapeHtml(fromVal)}" aria-label="Analytics start date">
          <label for="analyticsToDate" class="visually-hidden">To date</label>
          <input type="date" id="analyticsToDate" value="${escapeHtml(toVal)}" aria-label="Analytics end date">
          <button type="button" class="btn btn-sm btn-secondary" data-action="apply-analytics-range">Apply Range</button>
          <a id="analyticsExportCsvLink" class="btn btn-sm btn-ghost" href="/api/v1/admin/analytics/export?${exportQs.toString()}" download="ai-newshub-analytics.csv">Export CSV</a>
          <button type="button" class="btn btn-sm btn-primary" data-action="send-weekly-report">Send Weekly Report</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-tile"><span class="muted">DAU (24h)</span><strong>${escapeHtml(au.dau)}</strong></div>
        <div class="kpi-tile"><span class="muted">WAU (7d)</span><strong>${escapeHtml(au.wau)}</strong></div>
        <div class="kpi-tile"><span class="muted">MAU (30d)</span><strong>${escapeHtml(au.mau)}</strong></div>
        <div class="kpi-tile"><span class="muted">Stickiness</span><strong>${escapeHtml(au.stickinessPct)}%</strong></div>
        <div class="kpi-tile"><span class="muted">Avg Session</span><strong>${escapeHtml(sess.avgSeconds || 0)}s</strong></div>
        <div class="kpi-tile"><span class="muted">Median / P90</span><strong>${escapeHtml(sess.medianSeconds || 0)}s / ${escapeHtml(sess.p90Seconds || 0)}s</strong></div>
      </div>

      <div class="form-row-2">
        <div class="breakdown-box">
          <h4>Daily Active Users Trend</h4>
          ${renderBarChartSvg(dauSeriesItems, { ariaLabel: "Daily active users bar chart" })}
        </div>
        <div class="breakdown-box">
          <h4>Conversion Funnel (View &rarr; Summary &rarr; Read &rarr; Share)</h4>
          ${renderHorizontalFunnelSvg(funnel.stages || [])}
        </div>
      </div>

      <div class="form-row-2">
        <div class="breakdown-box">
          <h4>Language Split</h4>
          ${renderBarChartSvg(langItems, { ariaLabel: "Articles by language bar chart", barClass: "chart-bar-accent" })}
        </div>
        <div class="breakdown-box">
          <h4>Region Split</h4>
          ${renderBarChartSvg(regionItems, { ariaLabel: "Articles by region bar chart" })}
        </div>
      </div>

      <div class="form-row-2">
        <div class="breakdown-box">
          <h4>Top Articles &amp; Publishers</h4>
          <div class="table-wrapper" tabindex="0" role="region" aria-label="Top engaged articles">
            <table class="data-table">
              <thead><tr><th scope="col">Article</th><th scope="col">Source</th><th scope="col">Engagements</th><th scope="col">Reads / Shares</th></tr></thead>
              <tbody>
                ${(top.topArticles || []).length
                  ? top.topArticles
                      .slice(0, 6)
                      .map(
                        a => `
                        <tr>
                          <td>${escapeHtml(a.title)}</td>
                          <td>${escapeHtml(a.source)}</td>
                          <td><strong>${escapeHtml(a.totalEngagements)}</strong></td>
                          <td>${escapeHtml(a.reads)} / ${escapeHtml(a.shares)}</td>
                        </tr>`
                      )
                      .join("")
                  : `<tr><td colspan="4" class="muted">No engagement records in range.</td></tr>`}
              </tbody>
            </table>
          </div>
          <p class="news-meta">Top Topics: ${escapeHtml((top.topTopics || []).slice(0, 6).map(t => `${t.topic} (${t.articleCount})`).join(" • ") || "None")}</p>
        </div>

        <div class="breakdown-box">
          <h4>Weekly Retention Cohorts</h4>
          <div class="table-wrapper" tabindex="0" role="region" aria-label="Weekly retention cohorts">
            <table class="data-table">
              <thead><tr><th scope="col">Cohort Week</th><th scope="col">Size</th><th scope="col">W0</th><th scope="col">W1</th><th scope="col">W2</th><th scope="col">W3</th><th scope="col">W4</th></tr></thead>
              <tbody>
                ${cohorts.length
                  ? cohorts
                      .map(
                        c => `
                        <tr>
                          <td>${escapeHtml(c.cohortWeek)}</td>
                          <td><strong>${escapeHtml(c.cohortSize)}</strong></td>
                          <td>${escapeHtml(c.retention.week0)}%</td>
                          <td>${escapeHtml(c.retention.week1)}%</td>
                          <td>${escapeHtml(c.retention.week2)}%</td>
                          <td>${escapeHtml(c.retention.week3)}%</td>
                          <td>${escapeHtml(c.retention.week4)}%</td>
                        </tr>`
                      )
                      .join("")
                  : `<tr><td colspan="7" class="muted">No signup cohorts in window.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </article>

    <article class="surface-card full-span">
      <h3>Publisher Quality &amp; Ingestion Health Dashboard (${escapeHtml(pubQuality.length)})</h3>
      <div class="table-wrapper" tabindex="0" role="region" aria-label="Publisher ingestion health table">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">Publisher</th>
              <th scope="col">Status</th>
              <th scope="col">Success Rate</th>
              <th scope="col">Avg Latency</th>
              <th scope="col">Duplicate Rate</th>
              <th scope="col">Reputation &amp; Trend</th>
              <th scope="col">Errors / Action</th>
            </tr>
          </thead>
          <tbody>
            ${pubQuality.length
              ? pubQuality
                  .map(p => {
                    const ing = p.ingestion || {};
                    const badgeLevel = ing.autoDisabled || !p.active ? "Needs Review" : "Verified";
                    return `
                      <tr>
                        <td><strong>${escapeHtml(p.name)}</strong><div class="news-meta">${escapeHtml(String(p.language || "en").toUpperCase())} &bull; ${escapeHtml(p.category)}</div></td>
                        <td><span class="trust-badge" data-level="${badgeLevel}">${ing.autoDisabled ? "Auto-Disabled" : p.active ? "Active" : "Paused"}</span></td>
                        <td>${escapeHtml(ing.successRatePct ?? 100)}% (${escapeHtml(ing.totalRuns || 0)} runs)</td>
                        <td>${escapeHtml(ing.avgLatencyMs || 0)} ms</td>
                        <td>${escapeHtml(ing.duplicateRatePct ?? 0)}%</td>
                        <td><strong>${escapeHtml(p.reputation)}/100</strong> ${renderSparklineSvg(p.reputationTrend, `${p.name} reputation trend`)}</td>
                        <td>
                          ${ing.lastError ? `<div class="news-meta">${escapeHtml(ing.lastError)} (${escapeHtml(ing.consecutiveFailures)} fails)</div>` : `<span class="muted">Healthy</span>`}
                          ${ing.autoDisabled || !p.active
                            ? `<button type="button" class="btn btn-sm btn-secondary" data-action="re-enable-feed" data-publisher-id="${escapeHtml(p.publisherId)}">Re-enable Feed</button>`
                            : ""}
                        </td>
                      </tr>`;
                  })
                  .join("")
              : `<tr><td colspan="7" class="muted">No publishers registered.</td></tr>`}
          </tbody>
        </table>
      </div>
    </article>

    <article class="surface-card full-span">
      <h3>Feature Flags &amp; Percentage Rollout (${escapeHtml(flags.length)})</h3>
      <form id="featureFlagForm" class="audit-filter-bar">
        <label for="flagKeyInput" class="visually-hidden">Flag key</label>
        <input type="text" id="flagKeyInput" placeholder="flag_key" required>
        <label for="flagNameInput" class="visually-hidden">Flag name</label>
        <input type="text" id="flagNameInput" placeholder="Display Name" required>
        <label for="flagRolloutInput" class="visually-hidden">Rollout percentage</label>
        <input type="number" id="flagRolloutInput" min="0" max="100" value="100" title="Rollout %">
        <div class="scope-checkbox-row">
          <label><input type="checkbox" id="flagRoleReader"> reader</label>
          <label><input type="checkbox" id="flagRoleEditor"> editor</label>
          <label><input type="checkbox" id="flagRoleAdmin"> admin</label>
          <label><input type="checkbox" id="flagEnabledInput" checked> enabled</label>
        </div>
        <button type="submit" class="btn btn-sm btn-primary">Save Flag</button>
      </form>
      <div class="table-wrapper" tabindex="0" role="region" aria-label="Feature flags table">
        <table class="data-table">
          <thead><tr><th scope="col">Key</th><th scope="col">Name</th><th scope="col">State</th><th scope="col">Rollout</th><th scope="col">Target Roles</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            ${flags
              .map(
                f => `
                <tr>
                  <td><code>${escapeHtml(f.key)}</code></td>
                  <td><strong>${escapeHtml(f.name)}</strong><div class="news-meta">${escapeHtml(f.description || "")}</div></td>
                  <td><span class="trust-badge" data-level="${f.enabled ? "Verified" : "Needs Review"}">${f.enabled ? "Enabled" : "Disabled"}</span></td>
                  <td>${escapeHtml(f.rolloutPercentage)}%</td>
                  <td>${escapeHtml((f.targetRoles || []).length ? f.targetRoles.join(", ") : "All roles")}</td>
                  <td>
                    <button type="button" class="btn btn-sm btn-secondary" data-action="toggle-flag" data-flag-key="${escapeHtml(f.key)}" data-flag-enabled="${f.enabled ? "true" : "false"}" data-flag-name="${escapeHtml(f.name)}" data-flag-rollout="${escapeHtml(f.rolloutPercentage)}">
                      ${f.enabled ? "Disable" : "Enable"}
                    </button>
                    <button type="button" class="btn btn-sm btn-danger" data-action="delete-flag" data-flag-key="${escapeHtml(f.key)}">Delete</button>
                  </td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </article>

    <article class="surface-card full-span">
      <h3>Comment Moderation Appeals Queue (${escapeHtml(pendingAppeals.length)})</h3>
      ${pendingAppeals.length
        ? `<ul class="timeline-list">${pendingAppeals
            .map(
              c => `
              <li class="timeline-item">
                <div>
                  <strong>${escapeHtml(c.userName)}</strong>: "${escapeHtml(c.body)}"
                  <div class="news-meta">
                    Auto-Score: ${escapeHtml(c.moderation?.score ?? 0)} (${escapeHtml((c.moderation?.flags || []).join(", ") || "flagged")}) &bull;
                    Appeal reason: "${escapeHtml(c.appeal?.reason || "")}"
                  </div>
                </div>
                <div class="card-actions">
                  <button type="button" class="btn btn-sm btn-secondary" data-action="resolve-appeal" data-comment-id="${escapeHtml(c.commentId)}" data-decision="approve">Approve &amp; Restore</button>
                  <button type="button" class="btn btn-sm btn-danger" data-action="resolve-appeal" data-comment-id="${escapeHtml(c.commentId)}" data-decision="reject">Reject Appeal</button>
                </div>
              </li>`
            )
            .join("")}</ul>`
        : `<p class="muted">No pending moderation appeals.</p>`}
    </article>

    <article class="surface-card full-span">
      <h3>Content Takedown &amp; Tombstone Sync (${escapeHtml(takenDown.length)} active)</h3>
      <form id="takedownForm" class="audit-filter-bar">
        <label for="takedownNewsSelect" class="visually-hidden">Select article for takedown</label>
        <select id="takedownNewsSelect" aria-label="Select article for takedown" required>
          <option value="">Select published article...</option>
          ${recentArticles
            .map(a => `<option value="${escapeHtml(a.newsId)}">${escapeHtml(a.newsId)} &mdash; ${escapeHtml(a.title.slice(0, 64))}</option>`)
            .join("")}
        </select>
        <label for="takedownActionSelect" class="visually-hidden">Takedown action</label>
        <select id="takedownActionSelect" aria-label="Takedown action">
          <option value="unpublished">Unpublish (Propagate Tombstone)</option>
          <option value="flagged">Flag with Editorial Warning</option>
        </select>
        <label for="takedownReasonInput" class="visually-hidden">Takedown reason</label>
        <input type="text" id="takedownReasonInput" placeholder="Reason (e.g. Verified retraction / copyright)" required minlength="3">
        <button type="submit" class="btn btn-sm btn-danger">Apply Takedown</button>
      </form>
      ${takenDown.length
        ? `<ul class="timeline-list">${takenDown
            .map(
              art => `
              <li class="timeline-item">
                <div>
                  <strong>${escapeHtml(art.title)}</strong> (<code>${escapeHtml(art.newsId)}</code>)
                  <div class="news-meta">
                    Status: <strong>${escapeHtml(art.takedown?.status || art.moderationStatus)}</strong> &bull;
                    Reason: ${escapeHtml(art.takedown?.reason || "Policy action")} &bull;
                    At: ${escapeHtml(formatDate(art.takedown?.takenDownAt || art.publishedAt))}
                  </div>
                </div>
                <button type="button" class="btn btn-sm btn-secondary" data-action="restore-takedown" data-news-id="${escapeHtml(art.newsId)}">Restore</button>
              </li>`
            )
            .join("")}</ul>`
        : `<p class="muted">No active content takedowns or tombstones.</p>`}
    </article>

    <article class="surface-card full-span">
      <div class="section-header-row">
        <h3>Background Queues, Distributed Cache &amp; SSE Scaling</h3>
        <button type="button" class="btn btn-sm btn-secondary" data-action="flush-cache">Invalidate Cache Tags</button>
      </div>
      <div class="kpi-grid">
        <div class="kpi-tile"><span class="muted">Cache Driver</span><strong>${escapeHtml(cacheInfo.driver)}</strong></div>
        <div class="kpi-tile"><span class="muted">LRU Hit Rate</span><strong>${escapeHtml(cacheInfo.lru?.hitRatePct ?? 0)}%</strong></div>
        <div class="kpi-tile"><span class="muted">Queue Driver</span><strong>${escapeHtml(queueInfo.driver)}</strong></div>
        <div class="kpi-tile"><span class="muted">SSE EventBus</span><strong>${escapeHtml(busInfo.mode)} (${escapeHtml(busInfo.connectedClients || 0)})</strong></div>
      </div>
      <div class="table-wrapper" tabindex="0" role="region" aria-label="Background job queues table">
        <table class="data-table">
          <thead><tr><th scope="col">Queue</th><th scope="col">Waiting</th><th scope="col">Active</th><th scope="col">Retrying</th><th scope="col">Completed</th><th scope="col">Dead-Letter</th><th scope="col">Action</th></tr></thead>
          <tbody>
            ${queueRows.length
              ? queueRows
                  .map(
                    q => `
                    <tr>
                      <td><code>${escapeHtml(q.name)}</code></td>
                      <td>${escapeHtml(q.waiting || 0)}</td>
                      <td>${escapeHtml(q.active || 0)}</td>
                      <td>${escapeHtml(q.retrying || 0)}</td>
                      <td><strong>${escapeHtml(q.completed || 0)}</strong></td>
                      <td>${escapeHtml(q.deadLetterCount || 0)}</td>
                      <td>
                        ${(q.deadLetterCount || 0) > 0
                          ? `<button type="button" class="btn btn-sm btn-secondary" data-action="retry-dlq" data-queue-name="${escapeHtml(q.name)}">Retry DLQ</button>`
                          : `<span class="muted">Clean</span>`}
                      </td>
                    </tr>`
                  )
                  .join("")
              : `<tr><td colspan="7" class="muted">No queues registered.</td></tr>`}
          </tbody>
        </table>
      </div>
    </article>
  `;
}
