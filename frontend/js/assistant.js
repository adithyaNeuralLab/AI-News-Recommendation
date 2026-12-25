import { api } from "./api.js";
import { escapeHtml, formatDate } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";

const assistantModal = document.getElementById("assistantModal");
const assistantHistory = document.getElementById("assistantHistory");
const assistantForm = document.getElementById("assistantForm");
const assistantInput = document.getElementById("assistantInput");
const assistantLlmStatus = document.getElementById("assistantLlmStatus");

let activeContextNewsId = "";
let isStreaming = false;

function renderCitationChips(container, citations = []) {
  container.innerHTML = "";
  if (!Array.isArray(citations) || citations.length === 0) return;

  const heading = document.createElement("span");
  heading.className = "news-meta";
  heading.textContent = "Sources:";
  container.append(heading);

  for (const cite of citations) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip citation-chip";
    chip.dataset.action = "preview";
    chip.dataset.newsId = String(cite.newsId || "");
    chip.title = `${cite.source || "Unknown"} — ${cite.title || cite.newsId}`;
    const shortTitle =
      String(cite.title || cite.newsId).length > 48
        ? `${String(cite.title).slice(0, 45)}...`
        : String(cite.title || cite.newsId);
    chip.textContent = `[${cite.newsId}] ${shortTitle}`;
    chip.addEventListener("click", () => {
      if (assistantModal?.open) assistantModal.close();
    });
    container.append(chip);
  }
}

function renderFollowUpButtons(container, followUps = []) {
  container.innerHTML = "";
  if (!Array.isArray(followUps) || followUps.length === 0) return;

  for (const q of followUps) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm btn-secondary";
    btn.textContent = q;
    btn.addEventListener("click", () => sendAssistantQuestion(q));
    container.append(btn);
  }
}

function createMessageElement(role, text = "", citations = [], followUps = [], metaNote = "") {
  if (!assistantHistory) return null;
  const box = document.createElement("div");
  box.className = "assistant-msg";
  box.dataset.role = role;

  const headerRow = document.createElement("div");
  const label = document.createElement("strong");
  label.textContent = role === "user" ? "You: " : "AI Assistant: ";

  const content = document.createElement("span");
  content.className = "assistant-msg-text";
  content.textContent = text;
  headerRow.append(label, content);
  box.append(headerRow);

  const metaEl = document.createElement("div");
  metaEl.className = "news-meta";
  metaEl.textContent = metaNote;
  metaEl.hidden = !metaNote;
  box.append(metaEl);

  const citeRow = document.createElement("div");
  citeRow.className = "chip-row citation-row";
  renderCitationChips(citeRow, citations);
  box.append(citeRow);

  const followRow = document.createElement("div");
  followRow.className = "card-actions";
  renderFollowUpButtons(followRow, followUps);
  box.append(followRow);

  assistantHistory.append(box);
  assistantHistory.scrollTop = assistantHistory.scrollHeight;

  return { box, content, metaEl, citeRow, followRow };
}

function formatAssistantMeta(data) {
  if (!data) return "";
  const parts = [];
  if (typeof data.ragCount === "number" && data.ragCount > 0) {
    parts.push(`RAG: ${data.ragCount} source(s)`);
  }
  if (data.fallback) {
    parts.push("Local extractive mode");
  } else if (data.provider && data.provider !== "none") {
    parts.push(`${data.provider}${data.model ? ` (${data.model})` : ""}`);
  }
  if (data.cached) parts.push("Cached");
  if (data.injectionBlocked) parts.push("Prompt-injection sanitized");
  if (data.quota && typeof data.quota.remaining === "number") {
    parts.push(`Daily quota: ${data.quota.remaining}/${data.quota.limit} left`);
  }
  return parts.join(" • ");
}

async function refreshLlmStatusBar() {
  if (!assistantLlmStatus) return;
  try {
    const status = await api.getLlmStatus(appState.currentUserId);
    const modeLabel = status.enabled
      ? `LLM: ${status.provider} (${status.model}) • Daily quota: ${status.quota.remaining}/${status.quota.limit} remaining`
      : `Mode: Embedding RAG + Local Extractive (set LLM_PROVIDER in .env for Ollama/OpenAI/Anthropic)`;
    assistantLlmStatus.textContent = modeLabel;
  } catch {
    assistantLlmStatus.textContent = "";
  }
}

async function sendAssistantQuestion(question) {
  if (!question || isStreaming) return;
  isStreaming = true;
  createMessageElement("user", question);

  const msg = createMessageElement("assistant", "", [], [], "Retrieving relevant articles...");
  if (msg) msg.box.classList.add("assistant-streaming");

  let accumulated = "";

  try {
    let streamError = null;
    const finalData = await api.streamAssistantChat(
      {
        question,
        newsId: activeContextNewsId,
        userId: appState.currentUserId
      },
      {
        onMeta: meta => {
          if (!msg) return;
          renderCitationChips(msg.citeRow, meta.citations || []);
          const ragNote = meta.ragCount
            ? `Retrieved ${meta.ragCount} relevant source(s)...`
            : "Searching catalog...";
          msg.metaEl.textContent = ragNote;
          msg.metaEl.hidden = false;
        },
        onChunk: delta => {
          if (!msg || !delta) return;
          accumulated += delta;
          msg.content.textContent = accumulated;
          assistantHistory.scrollTop = assistantHistory.scrollHeight;
        },
        onDone: donePayload => {
          if (!msg) return;
          if (!accumulated && donePayload?.answer) {
            msg.content.textContent = donePayload.answer;
          }
          renderCitationChips(msg.citeRow, donePayload?.citations || []);
          renderFollowUpButtons(msg.followRow, donePayload?.suggestedFollowUps || []);
          const metaStr = formatAssistantMeta(donePayload);
          msg.metaEl.textContent = metaStr;
          msg.metaEl.hidden = !metaStr;
          assistantHistory.scrollTop = assistantHistory.scrollHeight;
        },
        onError: errPayload => {
          streamError = errPayload;
        }
      }
    );

    if (streamError) {
      throw new Error(streamError.message || "Assistant streaming failed");
    }

    if (finalData?.quota && assistantLlmStatus) {
      refreshLlmStatusBar();
    }
  } catch (err) {
    if (msg && !accumulated) {
      msg.content.textContent = err.message || "Unable to answer right now.";
      msg.metaEl.hidden = true;
    }
    showToast(err.message, "error");
  } finally {
    if (msg) msg.box.classList.remove("assistant-streaming");
    isStreaming = false;
  }
}

export function openAssistantModal(newsId = "", initialPrompt = "") {
  activeContextNewsId = newsId;
  if (assistantHistory && assistantHistory.children.length === 0) {
    createMessageElement(
      "assistant",
      "Ask me anything about the news catalog. I retrieve the most relevant articles via vector search, cite clickable sources, and stream answers live.",
      [],
      ["Summarize the top Technology story", "Compare sources on AI models", "Check credibility & bias"]
    );
  }
  refreshLlmStatusBar();
  if (!assistantModal.open) assistantModal.showModal();
  if (initialPrompt) {
    sendAssistantQuestion(initialPrompt);
  }
}

export function initAssistant() {
  document.getElementById("openAssistantBtn")?.addEventListener("click", () => {
    openAssistantModal("");
  });

  assistantForm?.addEventListener("submit", async e => {
    e.preventDefault();
    const q = assistantInput.value.trim();
    if (q.length < 2) return;
    assistantInput.value = "";
    await sendAssistantQuestion(q);
  });
}

export async function renderArticleComments(newsId) {
  const listEl = document.getElementById("commentsList");
  if (!listEl || !newsId) return;

  try {
    const comments = await api.getComments(newsId, appState.currentUserId);
    if (!comments.length) {
      listEl.innerHTML = `<p class="muted">No comments yet. Start the discussion!</p>`;
      return;
    }

    listEl.innerHTML = comments
      .map(c => {
        const isAuthor = c.userId === appState.currentUserId;
        const isHidden = c.status === "hidden";
        const appealStatus = c.appeal?.status || "none";
        return `
        <article class="comment-card">
          <div>
            <strong>${escapeHtml(c.userName)}</strong>
            <span class="news-meta">${escapeHtml(formatDate(c.createdAt))}</span>
            ${isHidden ? `<span class="trust-badge" data-level="Needs Review">Hidden by Auto-Moderation</span>` : ""}
            ${appealStatus === "pending" ? `<span class="chip">Appeal Pending</span>` : ""}
          </div>
          <p>${escapeHtml(c.body)}</p>
          <div class="card-actions">
            <button type="button" class="btn btn-sm btn-ghost" data-action="react-comment" data-comment-id="${escapeHtml(c.commentId)}" data-reaction="insightful" data-news-id="${escapeHtml(newsId)}">
              Insightful (${escapeHtml(c.reactions?.insightful || 0)})
            </button>
            <button type="button" class="btn btn-sm btn-ghost" data-action="react-comment" data-comment-id="${escapeHtml(c.commentId)}" data-reaction="agree" data-news-id="${escapeHtml(newsId)}">
              Agree (${escapeHtml(c.reactions?.agree || 0)})
            </button>
            <button type="button" class="btn btn-sm btn-ghost" data-action="report-comment" data-comment-id="${escapeHtml(c.commentId)}" data-news-id="${escapeHtml(newsId)}">
              Report
            </button>
            ${isAuthor && isHidden && appealStatus === "none"
              ? `<button type="button" class="btn btn-sm btn-secondary" data-action="appeal-comment" data-comment-id="${escapeHtml(c.commentId)}" data-news-id="${escapeHtml(newsId)}">Appeal Moderation</button>`
              : ""}
          </div>
        </article>
      `;
      })
      .join("");
  } catch (err) {
    listEl.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}
