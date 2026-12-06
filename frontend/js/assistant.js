import { api } from "./api.js";
import { escapeHtml, formatDate } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";

const assistantModal = document.getElementById("assistantModal");
const assistantHistory = document.getElementById("assistantHistory");
const assistantForm = document.getElementById("assistantForm");
const assistantInput = document.getElementById("assistantInput");

let activeContextNewsId = "";

function appendMessage(role, text, citations = [], followUps = []) {
  if (!assistantHistory) return;
  const box = document.createElement("div");
  box.className = "assistant-msg";
  box.dataset.role = role;

  const label = document.createElement("strong");
  label.textContent = role === "user" ? "You: " : "AI Assistant: ";

  const content = document.createElement("span");
  content.textContent = text;
  box.append(label, content);

  if (citations.length > 0) {
    const citeRow = document.createElement("div");
    citeRow.className = "news-meta";
    citeRow.textContent = `Sources: ${citations.map(c => `${c.source} (${c.title})`).join(" • ")}`;
    box.append(citeRow);
  }

  if (followUps.length > 0) {
    const followRow = document.createElement("div");
    followRow.className = "card-actions";
    for (const q of followUps) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-sm btn-secondary";
      btn.textContent = q;
      btn.addEventListener("click", () => sendAssistantQuestion(q));
      followRow.append(btn);
    }
    box.append(followRow);
  }

  assistantHistory.append(box);
  assistantHistory.scrollTop = assistantHistory.scrollHeight;
}

async function sendAssistantQuestion(question) {
  if (!question) return;
  appendMessage("user", question);

  try {
    const res = await api.chatAssistant({
      question,
      newsId: activeContextNewsId,
      userId: appState.currentUserId
    });
    appendMessage("assistant", res.answer, res.citations || [], res.suggestedFollowUps || []);
  } catch (err) {
    showToast(err.message, "error");
  }
}

export function openAssistantModal(newsId = "", initialPrompt = "") {
  activeContextNewsId = newsId;
  if (assistantHistory && assistantHistory.children.length === 0) {
    appendMessage(
      "assistant",
      "Ask me to summarize any story, check source credibility/bias, or compare how different publishers cover an event.",
      [],
      ["Summarize the top Technology story", "Compare sources on AI models", "Check credibility & bias"]
    );
  }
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
    const comments = await api.getComments(newsId);
    if (!comments.length) {
      listEl.innerHTML = `<p class="muted">No comments yet. Start the discussion!</p>`;
      return;
    }

    listEl.innerHTML = comments
      .map(
        c => `
        <article class="comment-card">
          <div><strong>${escapeHtml(c.userName)}</strong> <span class="news-meta">${escapeHtml(formatDate(c.createdAt))}</span></div>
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
          </div>
        </article>
      `
      )
      .join("");
  } catch (err) {
    listEl.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}
