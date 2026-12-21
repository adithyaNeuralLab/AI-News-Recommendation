import { api } from "./api.js";
import { escapeHtml } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";

const LANG_NAMES = {
  en: "English",
  kn: "ಕನ್ನಡ (KN)",
  hi: "हिन्दी (HI)",
  ta: "தமிழ் (TA)",
  te: "తెలుగు (TE)",
  mr: "मराठी (MR)",
  bn: "বাংলা (BN)"
};

/**
 * Render the Perspective Balance meter (bias + tone spread across user's reading history).
 */
export function renderPerspectiveBalance(container, balance) {
  if (!container) return;
  if (!balance) {
    container.hidden = true;
    return;
  }

  const bp = balance.biasPercent || {};
  const tp = balance.tonePercent || {};
  const factual = bp["Factual / Neutral"] ?? 0;
  const framing = bp["Slight Framing"] ?? 0;
  const opinion = bp["Opinion / Editorial"] ?? 0;

  container.hidden = false;
  container.innerHTML = `
    <div class="perspective-head">
      <div>
        <strong>Perspective Balance</strong>
        <span class="status-pill">${escapeHtml(balance.status || "Balanced")} (${escapeHtml(balance.balanceScore)}/100)</span>
      </div>
      <span class="news-meta">Based on ${escapeHtml(balance.sampleSize)} engaged/feed story(s)</span>
    </div>
    <div class="perspective-bars" aria-label="Political and editorial framing spread">
      <div class="perspective-bar-row">
        <span>Factual / Neutral</span>
        <progress class="category-progress" max="100" value="${escapeHtml(factual)}"></progress>
        <strong>${escapeHtml(factual)}%</strong>
      </div>
      <div class="perspective-bar-row">
        <span>Slight Framing</span>
        <progress class="category-progress" max="100" value="${escapeHtml(framing)}"></progress>
        <strong>${escapeHtml(framing)}%</strong>
      </div>
      <div class="perspective-bar-row">
        <span>Opinion / Editorial</span>
        <progress class="category-progress" max="100" value="${escapeHtml(opinion)}"></progress>
        <strong>${escapeHtml(opinion)}%</strong>
      </div>
    </div>
    <div class="chip-row">
      <span class="tag">Positive: ${escapeHtml(tp.Positive ?? 0)}%</span>
      <span class="tag">Analytical: ${escapeHtml(tp.Analytical ?? 0)}%</span>
      <span class="tag">Neutral: ${escapeHtml(tp.Neutral ?? 0)}%</span>
      <span class="tag">Negative: ${escapeHtml(tp.Negative ?? 0)}%</span>
    </div>
  `;
}

/**
 * Open the 2-step Cold-Start Onboarding & 10-card "Swipe to Teach" calibration modal.
 */
export async function openOnboardingModal({ onCompleted } = {}) {
  const modal = document.getElementById("onboardingModal");
  const body = document.getElementById("onboardingModalBody");
  const userId = appState.currentUserId;
  if (!modal || !body || !userId) return;

  body.innerHTML = `<p class="muted">Preparing your personalized 10-card calibration deck...</p>`;
  if (!modal.open) modal.showModal();

  try {
    const data = await api.getOnboardingCalibration(userId);
    const topics = data.options?.topics || [];
    const publishers = (data.options?.publishers || []).slice(0, 12);
    const languages = data.options?.languages || ["en", "kn", "hi", "ta", "te", "mr", "bn"];
    const cards = Array.isArray(data.calibrationCards) ? data.calibrationCards : [];

    const selectedTopics = new Set((data.currentSelection?.interests || []).map(x => x.toLowerCase()));
    const selectedPubs = new Set((data.currentSelection?.preferredPublishers || []).map(x => x.toLowerCase()));
    const selectedLangs = new Set((data.currentSelection?.readingLanguages || []).map(x => x.toLowerCase()));
    let explorationWeight = Number(data.currentSelection?.explorationWeight ?? 0.3);

    const swipes = [];
    let cardIdx = 0;

    const renderStep1 = () => {
      body.innerHTML = `
        <div class="stack-form">
          <p class="muted">Step 1 of 2: Pick topics, trusted publishers, and reading languages, then swipe 10 calibration cards to teach Model C your taste.</p>

          <fieldset class="interest-fieldset">
            <legend>Topics</legend>
            <div class="interest-checkboxes">
              ${topics
                .map(
                  t => `<label class="checkbox-pill"><input type="checkbox" name="obTopic" value="${escapeHtml(t)}" ${selectedTopics.has(t.toLowerCase()) ? "checked" : ""}><span>${escapeHtml(t)}</span></label>`
                )
                .join("")}
            </div>
          </fieldset>

          <fieldset class="interest-fieldset">
            <legend>Preferred Publishers</legend>
            <div class="interest-checkboxes">
              ${publishers
                .map(
                  p => `<label class="checkbox-pill"><input type="checkbox" name="obPub" value="${escapeHtml(p.name)}" ${selectedPubs.has(p.name.toLowerCase()) ? "checked" : ""}><span>${escapeHtml(p.name)} (${escapeHtml(String(p.language || "en").toUpperCase())})</span></label>`
                )
                .join("")}
            </div>
          </fieldset>

          <fieldset class="interest-fieldset">
            <legend>Reading Languages (leave empty for all)</legend>
            <div class="interest-checkboxes">
              ${languages
                .map(
                  l => `<label class="checkbox-pill"><input type="checkbox" name="obLang" value="${escapeHtml(l)}" ${selectedLangs.has(l.toLowerCase()) ? "checked" : ""}><span>${escapeHtml(LANG_NAMES[l] || l.toUpperCase())}</span></label>`
                )
                .join("")}
            </div>
          </fieldset>

          <div class="form-field">
            <label for="obExploreRange">Discovery Mode: Familiar &harr; Explore (<strong id="obExploreVal">${Math.round(explorationWeight * 100)}%</strong>)</label>
            <input type="range" id="obExploreRange" min="0" max="100" value="${Math.round(explorationWeight * 100)}">
          </div>

          <div class="modal-footer-end">
            <button type="button" id="obNextToSwipesBtn" class="btn btn-primary">Next: 10-Card Swipe Calibration &rarr;</button>
          </div>
        </div>
      `;

      const rangeEl = body.querySelector("#obExploreRange");
      const valEl = body.querySelector("#obExploreVal");
      rangeEl?.addEventListener("input", () => {
        explorationWeight = Number(rangeEl.value) / 100;
        if (valEl) valEl.textContent = `${rangeEl.value}%`;
      });

      body.querySelector("#obNextToSwipesBtn")?.addEventListener("click", () => {
        selectedTopics.clear();
        for (const cb of body.querySelectorAll('input[name="obTopic"]:checked')) {
          selectedTopics.add(cb.value);
        }
        selectedPubs.clear();
        for (const cb of body.querySelectorAll('input[name="obPub"]:checked')) {
          selectedPubs.add(cb.value);
        }
        selectedLangs.clear();
        for (const cb of body.querySelectorAll('input[name="obLang"]:checked')) {
          selectedLangs.add(cb.value);
        }
        renderStep2();
      });
    };

    const finishOnboarding = async () => {
      const interests = Array.from(selectedTopics);
      const preferredPublishers = Array.from(selectedPubs);
      const readingLanguages = Array.from(selectedLangs);

      try {
        const res = await api.completeOnboardingCalibration(userId, {
          interests: interests.length ? interests : undefined,
          preferredPublishers,
          readingLanguages,
          explorationWeight,
          swipes
        });
        modal.close();
        showToast(
          `Model C profile calibrated from ${res.swipesRecorded} swipe(s)!`,
          "success"
        );
        await onCompleted?.();
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    const renderStep2 = () => {
      if (cardIdx >= cards.length) {
        const likedCount = swipes.filter(s => s.decision === "like").length;
        body.innerHTML = `
          <div class="swipe-complete-box">
            <h3>Calibration Ready!</h3>
            <p class="muted">You reviewed ${escapeHtml(swipes.length)} stories (${escapeHtml(likedCount)} liked, ${escapeHtml(swipes.length - likedCount)} skipped). Save now to build your Model C embedding profile.</p>
            <div class="card-actions">
              <button type="button" id="obSaveCalibrationBtn" class="btn btn-primary">Save &amp; Build Model C Feed</button>
            </div>
          </div>
        `;
        body.querySelector("#obSaveCalibrationBtn")?.addEventListener("click", finishOnboarding);
        return;
      }

      const card = cards[cardIdx];
      const pct = Math.round(((cardIdx + 1) / Math.max(1, cards.length)) * 100);
      body.innerHTML = `
        <div class="swipe-deck">
          <div class="swipe-progress-row">
            <strong>Card ${escapeHtml(cardIdx + 1)} of ${escapeHtml(cards.length)}</strong>
            <span class="news-meta">Use buttons or Left / Right arrow keys</span>
          </div>
          <progress class="category-progress" max="100" value="${escapeHtml(pct)}"></progress>

          <article class="swipe-card">
            <div class="news-card-header">
              <span class="category-badge">${escapeHtml(card.category || "General")}</span>
              <span class="lang-badge">${escapeHtml(String(card.language || "en").toUpperCase())}</span>
              <span class="bias-badge">${escapeHtml(card.bias?.label || "Factual / Neutral")}</span>
            </div>
            <h3>${escapeHtml(card.title)}</h3>
            <p class="news-description">${escapeHtml(card.summaryShort)}</p>
            <div class="news-meta">${escapeHtml(card.source || "NewsHub")} &bull; Tone: ${escapeHtml(card.sentiment || "Neutral")}</div>
          </article>

          <div class="swipe-actions">
            <button type="button" id="swipeSkipBtn" class="btn btn-secondary">&larr; Skip / Fewer like this</button>
            <button type="button" id="swipeLikeBtn" class="btn btn-primary">More like this &rarr;</button>
          </div>
          <div class="modal-footer-end">
            <button type="button" id="obFinishEarlyBtn" class="btn btn-sm btn-ghost">Finish &amp; Save Now</button>
          </div>
        </div>
      `;

      const recordChoice = decision => {
        swipes.push({ newsId: card.newsId, decision });
        cardIdx += 1;
        renderStep2();
      };

      body.querySelector("#swipeSkipBtn")?.addEventListener("click", () => recordChoice("skip"));
      body.querySelector("#swipeLikeBtn")?.addEventListener("click", () => recordChoice("like"));
      body.querySelector("#obFinishEarlyBtn")?.addEventListener("click", finishOnboarding);

      const onKey = e => {
        if (!modal.open) {
          document.removeEventListener("keydown", onKey);
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          document.removeEventListener("keydown", onKey);
          recordChoice("skip");
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          document.removeEventListener("keydown", onKey);
          recordChoice("like");
        }
      };
      document.addEventListener("keydown", onKey, { once: true });
    };

    renderStep1();
  } catch (err) {
    body.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}
