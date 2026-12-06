import { api } from "./api.js";
import { escapeHtml, formatDate, sanitizeHttpUrl } from "./sanitize.js";
import { appState, getUserActionSet } from "./state.js";
import { applyThemePreference, getStoredThemePreference } from "./theme.js";
import { showToast } from "./toast.js";

const articleModal = document.getElementById("articleModal");
const addArticleModal = document.getElementById("addArticleModal");
const profileModal = document.getElementById("profileModal");
const confirmDeleteModal = document.getElementById("confirmDeleteModal");

let profileMode = "edit";
let pendingDeleteNewsId = null;

/**
 * Progressive enhancement light-dismiss fallback when <dialog closedby="any"> is unsupported.
 */
function setupLightDismissFallback() {
  if ("closedBy" in HTMLDialogElement.prototype) return;

  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", e => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener("pointerup", e => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function resetReturnValueOnClose() {
  for (const dialog of document.querySelectorAll("dialog")) {
    if (dialog.id === "confirmDeleteModal") continue;
    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
    });
  }
}

function bindCloseButtons() {
  const supportsInvoker = "commandForElement" in HTMLButtonElement.prototype;
  document.addEventListener("click", e => {
    const btn = e.target.closest("[data-close-modal]");
    if (!btn) return;
    if (supportsInvoker && btn.hasAttribute("command")) return;
    const modal = document.getElementById(btn.dataset.closeModal);
    if (modal && modal.open) modal.close();
  });
}

export function openArticleModal(article) {
  if (!articleModal || !article) return;

  const badges = document.getElementById("articleModalBadges");
  const titleEl = document.getElementById("articleModalTitle");
  const metaEl = document.getElementById("articleModalMeta");
  const bodyEl = document.getElementById("articleModalBody");
  const keywordsEl = document.getElementById("articleModalKeywords");
  const breakdownEl = document.getElementById("articleModalBreakdown");
  const actionsEl = document.getElementById("articleModalActions");
  const externalLink = document.getElementById("articleModalExternalLink");

  badges.innerHTML = `
    <span class="category-badge">${escapeHtml(article.category || "General")}</span>
    <span class="sentiment-badge">${escapeHtml(article.sentiment || "Neutral")} &bull; ${escapeHtml(article.readingTimeMinutes || 1)} min read</span>
  `;

  titleEl.textContent = article.title;
  metaEl.textContent = `${article.source || "Unknown"} • ${formatDate(article.publishedAt)}`;
  bodyEl.textContent = article.description || "No summary provided for this article.";

  keywordsEl.innerHTML = (article.keywords || [])
    .map(k => `<span class="tag">${escapeHtml(k)}</span>`)
    .join("");

  if (article.breakdown) {
    breakdownEl.hidden = false;
    breakdownEl.innerHTML = `
      <strong>AI Score Breakdown (Total: ${escapeHtml(article.score)})</strong>
      <div class="news-meta">
        Interests: +${escapeHtml(article.breakdown.interestMatch)} &bull;
        Keywords: +${escapeHtml(article.breakdown.keywordMatch)} &bull;
        History: +${escapeHtml(article.breakdown.behaviorScore)} &bull;
        Recency: +${escapeHtml(article.breakdown.recencyScore)}
      </div>
    `;
  } else {
    breakdownEl.hidden = true;
    breakdownEl.innerHTML = "";
  }

  const actionSet = getUserActionSet(article.newsId);
  const isRead = article.userState?.isRead ?? actionSet.has("read");
  const isLiked = article.userState?.isLiked ?? actionSet.has("like");
  const isBookmarked = article.userState?.isBookmarked ?? actionSet.has("bookmark");

  actionsEl.innerHTML = `
    <button type="button" class="btn btn-sm ${isRead ? "btn-active" : "btn-secondary"}" data-action="interact" data-interaction="read" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${isRead}">${isRead ? "Read" : "Mark Read"}</button>
    <button type="button" class="btn btn-sm ${isLiked ? "btn-active" : "btn-secondary"}" data-action="interact" data-interaction="like" data-toggle="true" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${isLiked}">${isLiked ? "Liked" : "Like"}</button>
    <button type="button" class="btn btn-sm ${isBookmarked ? "btn-active" : "btn-secondary"}" data-action="interact" data-interaction="bookmark" data-toggle="true" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${isBookmarked}">${isBookmarked ? "Saved" : "Bookmark"}</button>
  `;

  const safeUrl = sanitizeHttpUrl(article.url);
  if (safeUrl === "#") {
    externalLink.hidden = true;
  } else {
    externalLink.hidden = false;
    externalLink.href = safeUrl;
  }

  if (!articleModal.open) {
    articleModal.showModal();
  }
}

export function initAddArticleModal({ onCreated }) {
  const form = document.getElementById("addArticleForm");
  const titleInput = document.getElementById("articleTitleInput");
  const urlInput = document.getElementById("articleUrlInput");
  const titleError = document.getElementById("articleTitleError");
  const urlError = document.getElementById("articleUrlError");
  const submitBtn = document.getElementById("publishArticleSubmit");

  function validateTitle() {
    const val = titleInput.value.trim();
    if (val.length < 5) {
      titleInput.setAttribute("aria-invalid", "true");
      titleError.textContent = "Headline must be at least 5 characters.";
      return false;
    }
    titleInput.removeAttribute("aria-invalid");
    titleError.textContent = "";
    return true;
  }

  function validateUrl() {
    const val = urlInput.value.trim();
    if (!val) {
      urlInput.removeAttribute("aria-invalid");
      urlError.textContent = "";
      return true;
    }
    if (sanitizeHttpUrl(val) === "#") {
      urlInput.setAttribute("aria-invalid", "true");
      urlError.textContent = "Enter a valid URL starting with http:// or https://.";
      return false;
    }
    urlInput.removeAttribute("aria-invalid");
    urlError.textContent = "";
    return true;
  }

  titleInput.addEventListener("blur", validateTitle);
  titleInput.addEventListener("input", () => {
    if (titleInput.getAttribute("aria-invalid") === "true") validateTitle();
  });
  urlInput.addEventListener("blur", validateUrl);
  urlInput.addEventListener("input", () => {
    if (urlInput.getAttribute("aria-invalid") === "true") validateUrl();
  });

  document.getElementById("addArticleBtn").addEventListener("click", () => {
    form.reset();
    titleInput.removeAttribute("aria-invalid");
    urlInput.removeAttribute("aria-invalid");
    titleError.textContent = "";
    urlError.textContent = "";
    addArticleModal.showModal();
  });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const okTitle = validateTitle();
    const okUrl = validateUrl();
    if (!okTitle) {
      titleInput.focus();
      return;
    }
    if (!okUrl) {
      urlInput.focus();
      return;
    }

    submitBtn.disabled = true;
    try {
      const formData = new FormData(form);
      const created = await api.createNews({
        title: String(formData.get("title") || "").trim(),
        description: String(formData.get("description") || "").trim(),
        source: String(formData.get("source") || "").trim() || "Community Desk",
        url: String(formData.get("url") || "").trim() || "#"
      });
      addArticleModal.close();
      showToast(`Published under ${created.category}`, "success");
      await onCreated();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      submitBtn.disabled = false;
    }
  });
}

export function initProfileModal({ onSaved }) {
  const form = document.getElementById("profileForm");
  const modalTitle = document.getElementById("profileModalTitle");
  const nameInput = document.getElementById("profileNameInput");
  const emailInput = document.getElementById("profileEmailInput");
  const customInput = document.getElementById("customInterestsInput");
  const nameError = document.getElementById("profileNameError");
  const emailError = document.getElementById("profileEmailError");
  const interestError = document.getElementById("profileInterestError");
  const submitBtn = document.getElementById("profileSubmitBtn");

  function openProfile(mode) {
    profileMode = mode;
    form.reset();
    nameError.textContent = "";
    emailError.textContent = "";
    interestError.textContent = "";
    nameInput.removeAttribute("aria-invalid");
    emailInput.removeAttribute("aria-invalid");

    const storedTheme = getStoredThemePreference();
    const themeRadio = form.querySelector(`input[name="themeChoice"][value="${storedTheme}"]`);
    if (themeRadio) themeRadio.checked = true;

    const checkboxes = [...form.querySelectorAll('input[name="interest"]')];
    const presetValues = new Set(checkboxes.map(cb => cb.value.toLowerCase()));

    if (mode === "edit" && appState.currentUser) {
      modalTitle.textContent = `Edit Reader: ${appState.currentUser.name}`;
      submitBtn.textContent = "Save Changes";
      nameInput.value = appState.currentUser.name || "";
      emailInput.value = appState.currentUser.email || "";

      const userInterests = appState.currentUser.interests || [];
      const userSet = new Set(userInterests.map(x => x.toLowerCase()));
      const custom = [];

      for (const cb of checkboxes) {
        cb.checked = userSet.has(cb.value.toLowerCase());
      }
      for (const item of userInterests) {
        if (!presetValues.has(item.toLowerCase())) custom.push(item);
      }
      customInput.value = custom.join(", ");
    } else {
      modalTitle.textContent = "Create New Reader Profile";
      submitBtn.textContent = "Create Reader";
      for (const cb of checkboxes) {
        cb.checked = cb.value === "Technology" || cb.value === "AI";
      }
    }

    profileModal.showModal();
  }

  document.getElementById("editProfileBtn").addEventListener("click", () => openProfile("edit"));
  document.getElementById("newUserBtn").addEventListener("click", () => openProfile("create"));

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const email = emailInput.value.trim();

    if (name.length < 2) {
      nameInput.setAttribute("aria-invalid", "true");
      nameError.textContent = "Name must be at least 2 characters.";
      nameInput.focus();
      return;
    }
    nameInput.removeAttribute("aria-invalid");
    nameError.textContent = "";

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      emailInput.setAttribute("aria-invalid", "true");
      emailError.textContent = "Enter a valid email address.";
      emailInput.focus();
      return;
    }
    emailInput.removeAttribute("aria-invalid");
    emailError.textContent = "";

    const checked = [...form.querySelectorAll('input[name="interest"]:checked')].map(el => el.value);
    const custom = customInput.value
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    const interests = Array.from(new Set([...checked, ...custom]));

    if (interests.length === 0) {
      interestError.textContent = "Select or enter at least one interest topic.";
      return;
    }
    interestError.textContent = "";

    const themeChoice = form.querySelector('input[name="themeChoice"]:checked')?.value || "system";
    applyThemePreference(themeChoice);

    submitBtn.disabled = true;
    try {
      let targetUserId = appState.currentUserId;
      if (profileMode === "edit" && appState.currentUserId) {
        await api.updateUser(appState.currentUserId, { name, email, interests });
        showToast("Reader profile updated", "success");
      } else {
        const created = await api.createUser({ name, email, interests });
        targetUserId = created.userId;
        showToast(`Created reader ${created.name}`, "success");
      }
      profileModal.close();
      await onSaved(targetUserId);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      submitBtn.disabled = false;
    }
  });
}

export function initDeleteModal({ onDeleted }) {
  confirmDeleteModal.addEventListener("close", async () => {
    const choice = confirmDeleteModal.returnValue;
    confirmDeleteModal.returnValue = "";
    const targetId = pendingDeleteNewsId;
    pendingDeleteNewsId = null;

    if (choice !== "delete" || !targetId) return;

    try {
      await api.deleteNews(targetId);
      showToast("Article deleted", "success");
      await onDeleted();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

export function requestDeleteArticle(article) {
  if (!confirmDeleteModal || !article) return;
  pendingDeleteNewsId = article.newsId;
  document.getElementById("confirmDeleteMessage").textContent =
    `Delete "${article.title}" and its associated interaction records?`;
  confirmDeleteModal.showModal();
}

export function initModals(callbacks) {
  setupLightDismissFallback();
  resetReturnValueOnClose();
  bindCloseButtons();
  initAddArticleModal({ onCreated: callbacks.onRefresh });
  initProfileModal({ onSaved: callbacks.onUserChanged });
  initDeleteModal({ onDeleted: callbacks.onRefresh });
}
