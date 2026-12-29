import { api } from "./api.js";
import { escapeHtml } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";

let activePeriod = "weekly";
let activeLeagueFilter = "All";
let lastWrappedReport = null;

function drawWrappedCanvas(canvas, report) {
  if (!canvas || !report) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const W = canvas.width;
  const H = canvas.height;

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, "#0f172a");
  grad.addColorStop(0.55, "#1e3a8a");
  grad.addColorStop(1, "#0d9488");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Subtle decorative circles
  ctx.fillStyle = "rgba(255,255,255,0.06)";
  ctx.beginPath();
  ctx.arc(W - 120, 120, 180, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(140, H - 80, 140, 0, Math.PI * 2);
  ctx.fill();

  // Brand tag
  ctx.fillStyle = "#38bdf8";
  ctx.font = "bold 24px system-ui, -apple-system, sans-serif";
  ctx.fillText("AI NEWSHUB v4.0 · READER WRAPPED", 64, 78);

  // Headline & persona
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 48px system-ui, -apple-system, sans-serif";
  ctx.fillText(report.shareCard?.headline || `${report.userName}'s Wrapped`, 64, 150);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "600 26px system-ui, -apple-system, sans-serif";
  ctx.fillText(report.shareCard?.subtitle || report.readerPersona || "", 64, 198);

  // 4 highlight stat tiles
  const highlights = report.shareCard?.highlights || [];
  highlights.slice(0, 4).forEach((line, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 64 + col * 545;
    const y = 248 + row * 126;

    ctx.fillStyle = "rgba(15, 23, 42, 0.52)";
    ctx.fillRect(x, y, 520, 102);
    ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, 520, 102);

    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 24px system-ui, -apple-system, sans-serif";
    ctx.fillText(line.slice(0, 46), x + 24, y + 60);
  });

  // Footer badge strip
  const badgeLine = (report.gamification?.badges || []).slice(0, 4).join("  ·  ") || "Fact-Checker & Explorer";
  ctx.fillStyle = "#94a3b8";
  ctx.font = "500 20px system-ui, -apple-system, sans-serif";
  ctx.fillText(`Badges: ${badgeLine}`, 64, H - 54);
}

function renderWrappedContent(container, report, gamProfile, leaderboard) {
  const stats = report.stats || {};
  const bias = report.biasBalance || {};
  const topicsHtml = (report.topTopics || []).length
    ? report.topTopics
        .map(
          t => `
          <div class="why-bar-row">
            <div class="why-bar-head">
              <span>${escapeHtml(t.name)}</span>
              <strong>${escapeHtml(t.count)} (${escapeHtml(t.pct)}%)</strong>
            </div>
            <progress class="why-progress" max="100" value="${escapeHtml(t.pct)}"></progress>
          </div>
        `
        )
        .join("")
    : `<p class="muted">Engage with articles to unlock your top beats.</p>`;

  const langsHtml = (report.languagesRead || []).length
    ? report.languagesRead
        .map(l => `<span class="chip">${escapeHtml(l.code.toUpperCase())} · ${escapeHtml(l.pct)}%</span>`)
        .join("")
    : `<span class="chip">EN · 100%</span>`;

  const challengesHtml = (gamProfile?.challenges || [])
    .map(
      ch => `
      <div class="challenge-row">
        <div class="why-bar-head">
          <span><strong>${escapeHtml(ch.title)}</strong> <span class="tag">${escapeHtml(ch.family)}</span></span>
          <strong>${escapeHtml(ch.current)}/${escapeHtml(ch.target)} ${ch.completed ? "✓" : `(+${escapeHtml(ch.xpReward)} XP)`}</strong>
        </div>
        <progress class="why-progress" max="100" value="${escapeHtml(ch.progressPct)}"></progress>
      </div>
    `
    )
    .join("");

  const familiesHtml = (gamProfile?.badgeFamilies || [])
    .map(
      fam => `
      <div class="badge-family-card">
        <div class="why-bar-head">
          <strong>${escapeHtml(fam.family)}</strong>
          <span class="status-note">${escapeHtml(fam.earnedCount)}/${escapeHtml(fam.totalCount)}</span>
        </div>
        <p class="news-meta">${escapeHtml(fam.description)}</p>
        <div class="chip-row">
          ${fam.badges
            .map(
              b => `<span class="${b.earned ? "category-badge" : "tag"}" title="${escapeHtml(b.rule)}">${b.earned ? "★ " : ""}${escapeHtml(b.name)}</span>`
            )
            .join("")}
        </div>
      </div>
    `
    )
    .join("");

  const boardRows = (leaderboard?.entries || []).length
    ? leaderboard.entries
        .map(
          e => `
          <tr class="${e.isYou ? "leaderboard-you" : ""}">
            <td>#${escapeHtml(e.rank)}</td>
            <td><strong>${escapeHtml(e.alias)}</strong>${e.isYou ? " (You)" : ""}</td>
            <td><span class="category-badge">${escapeHtml(e.leagueTier)}</span></td>
            <td>${escapeHtml(e.weeklyXp)} XP</td>
            <td>${escapeHtml(e.xp)} XP</td>
            <td>${escapeHtml(e.streakDays)}d · ${escapeHtml(e.badgeCount)}</td>
          </tr>
        `
        )
        .join("")
    : `<tr><td colspan="6" class="muted">No opted-in readers in this league yet.</td></tr>`;

  container.innerHTML = `
    <div class="toolbar">
      <div class="btn-group" role="group" aria-label="Wrapped period">
        <button type="button" class="btn btn-sm ${activePeriod === "weekly" ? "btn-active" : "btn-secondary"}" data-wrapped-period="weekly">Weekly Wrapped (7d)</button>
        <button type="button" class="btn btn-sm ${activePeriod === "yearly" ? "btn-active" : "btn-secondary"}" data-wrapped-period="yearly">Year in News (365d)</button>
      </div>
      <div class="status-pill">${escapeHtml(report.readerPersona)} &bull; ${escapeHtml(report.gamification?.leagueTier || "Bronze")} League</div>
    </div>

    <div class="wrapped-grid">
      <section class="surface-card">
        <h3>${escapeHtml(report.periodLabel)} Stats</h3>
        <div class="stats-grid">
          <div class="stat-card"><span class="stat-label">Stories Read</span><strong class="stat-value">${escapeHtml(stats.articlesRead || 0)}</strong></div>
          <div class="stat-card"><span class="stat-label">Reading Time</span><strong class="stat-value">${escapeHtml(stats.estimatedMinutes || 0)}m</strong></div>
          <div class="stat-card"><span class="stat-label">Streak</span><strong class="stat-value">${escapeHtml(report.gamification?.streakDays || 1)}d</strong></div>
          <div class="stat-card"><span class="stat-label">Balance Score</span><strong class="stat-value">${escapeHtml(bias.balanceScore || 85)}</strong></div>
        </div>
        <h4>Top Topics</h4>
        <div class="why-bars">${topicsHtml}</div>
        <h4>Bias &amp; Perspective Balance</h4>
        <div class="news-meta">
          Factual: ${escapeHtml(bias.factualPct || 0)}% &bull;
          Slight Framing: ${escapeHtml(bias.slightFramingPct || 0)}% &bull;
          Opinion: ${escapeHtml(bias.opinionPct || 0)}%
        </div>
        <h4>Languages Read</h4>
        <div class="chip-row">${langsHtml}</div>
      </section>

      <section class="surface-card">
        <h3>Shareable Wrapped Card</h3>
        <div class="share-card-preview-wrap">
          <canvas id="wrappedCardCanvas" class="share-card-canvas wrapped-canvas" width="1200" height="630" aria-label="Shareable reader wrapped card"></canvas>
        </div>
        <div class="card-actions">
          <button type="button" id="downloadWrappedPngBtn" class="btn btn-sm btn-primary">Download PNG Card</button>
        </div>
      </section>
    </div>

    <section class="surface-card">
      <h3>Gamification v2: Weekly Challenges (${escapeHtml(gamProfile?.weekKey || "")})</h3>
      <div class="why-bars">${challengesHtml}</div>
    </section>

    <section class="surface-card">
      <h3>Badge Families (Fact-Checker, Polyglot, Explorer &amp; Core)</h3>
      <div class="wrapped-grid">${familiesHtml}</div>
    </section>

    <section class="surface-card">
      <div class="toolbar">
        <div>
          <h3>Privacy-Safe Leagues &amp; Leaderboards (Opt-In Only)</h3>
          <p class="news-meta">${escapeHtml(leaderboard?.privacyNotice || "")}</p>
        </div>
        <select id="leaderboardLeagueSelect" aria-label="Filter league tier">
          <option value="All">All Leagues</option>
          <option value="Platinum">Platinum (700+ XP)</option>
          <option value="Gold">Gold (300+ XP)</option>
          <option value="Silver">Silver (100+ XP)</option>
          <option value="Bronze">Bronze (0+ XP)</option>
        </select>
      </div>

      <form id="leagueOptInForm" class="comment-form">
        <label class="checkbox-inline">
          <input type="checkbox" id="leagueOptInCheckbox" ${gamProfile?.leagueOptIn ? "checked" : ""}>
          <span>Opt in to public alias leaderboard</span>
        </label>
        <label for="leagueAliasInput" class="visually-hidden">Public alias</label>
        <input type="text" id="leagueAliasInput" maxlength="32" value="${escapeHtml(gamProfile?.displayAlias || "")}" placeholder="Public alias (no real name/email)">
        <button type="submit" class="btn btn-sm btn-primary">Save Privacy Setting</button>
      </form>

      <div class="table-wrapper">
        <table class="data-table">
          <thead>
            <tr>
              <th>Rank</th>
              <th>Alias</th>
              <th>League</th>
              <th>Weekly XP</th>
              <th>Total XP</th>
              <th>Streak / Badges</th>
            </tr>
          </thead>
          <tbody>${boardRows}</tbody>
        </table>
      </div>
    </section>
  `;

  const leagueSel = container.querySelector("#leaderboardLeagueSelect");
  if (leagueSel) leagueSel.value = activeLeagueFilter;

  const canvas = container.querySelector("#wrappedCardCanvas");
  drawWrappedCanvas(canvas, report);

  container.querySelector("#downloadWrappedPngBtn")?.addEventListener("click", () => {
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `ainewshub-${activePeriod}-wrapped-${report.userId}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    showToast("Wrapped PNG card downloaded", "success");
  });

  container.querySelectorAll("[data-wrapped-period]").forEach(btn => {
    btn.addEventListener("click", () => {
      activePeriod = btn.dataset.wrappedPeriod === "yearly" ? "yearly" : "weekly";
      loadAndRenderWrapped(container);
    });
  });

  leagueSel?.addEventListener("change", e => {
    activeLeagueFilter = e.target.value;
    loadAndRenderWrapped(container);
  });

  container.querySelector("#leagueOptInForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const leagueOptIn = Boolean(container.querySelector("#leagueOptInCheckbox")?.checked);
      const displayAlias = container.querySelector("#leagueAliasInput")?.value.trim() || "";
      await api.updateLeagueOptIn(appState.currentUserId, { leagueOptIn, displayAlias });
      showToast(leagueOptIn ? "Opted in to league leaderboard" : "Opted out of public leaderboard", "success");
      await loadAndRenderWrapped(container);
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

async function loadAndRenderWrapped(container) {
  const userId = appState.currentUserId;
  if (!userId) return;
  container.innerHTML = `<p class="muted">Building your Wrapped report, challenges, and league standings...</p>`;
  try {
    const [report, gamProfile, leaderboard] = await Promise.all([
      api.getWrappedReport(userId, activePeriod),
      api.getGamificationProfile(userId),
      api.getLeaderboard({ league: activeLeagueFilter, userId })
    ]);
    lastWrappedReport = report;
    renderWrappedContent(container, report, gamProfile, leaderboard);
  } catch (err) {
    container.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

export async function openWrappedModal(period = "weekly") {
  const modal = document.getElementById("wrappedModal");
  const body = document.getElementById("wrappedModalBody");
  if (!modal || !body) return;

  activePeriod = period === "yearly" ? "yearly" : "weekly";
  if (!modal.open) modal.showModal();
  await loadAndRenderWrapped(body);
}

export function getLastWrappedReport() {
  return lastWrappedReport;
}
