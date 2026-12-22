import { api } from "./api.js";
import { escapeHtml } from "./sanitize.js";
import { appState, findArticleById } from "./state.js";
import { showToast } from "./toast.js";
import { openReaderMode } from "./readerMode.js";
import { openShareCardModal } from "./shareCard.js";

let draggedNewsId = "";
let draggedCollectionId = "";

/**
 * Load and render the Read-Later Queue summary ("You have X min of reading")
 * and the user's Collections / Folders with drag-and-drop reordering, public slugs, and MD/PDF export.
 */
export async function loadReadingVaultExtras() {
  const userId = appState.currentUserId;
  const queueBanner = document.getElementById("readLaterBanner");
  const collectionsContainer = document.getElementById("collectionsContainer");
  if (!userId) return;

  try {
    const [queue, collections] = await Promise.all([
      api.getReadLaterQueue(userId).catch(() => null),
      api.listCollections(userId).catch(() => [])
    ]);

    if (queueBanner && queue) {
      queueBanner.hidden = false;
      queueBanner.innerHTML = `
        <div>
          <strong>Read-Later Queue: ${escapeHtml(queue.summaryText)}</strong>
          <span class="news-meta"> (${escapeHtml(queue.count)} unread saved story(s))</span>
        </div>
        <div class="card-actions">
          <a class="btn btn-sm btn-secondary" href="/api/v1/annotations/${encodeURIComponent(userId)}/export?format=md" download>Export Highlights (.md)</a>
          <a class="btn btn-sm btn-secondary" href="/api/v1/annotations/${encodeURIComponent(userId)}/export?format=pdf" download>Export Highlights (.pdf)</a>
        </div>
      `;
    }

    if (collectionsContainer) {
      renderCollectionsList(collectionsContainer, Array.isArray(collections) ? collections : []);
    }
  } catch {
    // Graceful offline behavior
  }
}

function renderCollectionsList(container, collections) {
  const userId = appState.currentUserId;
  const catalogOptions = (appState.allNews || [])
    .slice(0, 25)
    .map(a => `<option value="${escapeHtml(a.newsId)}">${escapeHtml(a.title.slice(0, 70))}</option>`)
    .join("");

  if (!collections.length) {
    container.innerHTML = `<p class="muted">No reading collections yet. Create a folder above to organize stories, reorder them with drag-and-drop, share a public slug, or export to Markdown/PDF.</p>`;
    return;
  }

  container.innerHTML = collections
    .map(col => {
      const shareUrl = `${window.location.origin}/?collection=${encodeURIComponent(col.slug || "")}`;
      const itemsHtml = (col.articles || []).length
        ? `<ol class="timeline-list collection-drop-list" data-collection-id="${escapeHtml(col.collectionId)}">
            ${col.articles
              .map(
                (art, idx) => `
                <li class="timeline-item collection-drag-item" draggable="true" data-collection-id="${escapeHtml(col.collectionId)}" data-news-id="${escapeHtml(art.newsId)}">
                  <div>
                    <span class="drag-handle" aria-hidden="true">&#8942;&#8942;</span>
                    <strong>${escapeHtml(idx + 1)}. ${escapeHtml(art.title)}</strong>
                    <div class="news-meta">${escapeHtml(art.source || "Unknown")} &bull; ${escapeHtml(art.estimatedReadingMinutes || 1)} min read</div>
                  </div>
                  <div class="card-actions">
                    <button type="button" class="btn btn-sm btn-secondary" data-col-reader="${escapeHtml(art.newsId)}">Reader</button>
                    <button type="button" class="btn btn-sm btn-ghost" data-col-share="${escapeHtml(art.newsId)}">Card</button>
                    <button type="button" class="btn btn-sm btn-ghost" data-col-remove="${escapeHtml(col.collectionId)}" data-news-id="${escapeHtml(art.newsId)}">Remove</button>
                  </div>
                </li>
              `
              )
              .join("")}
          </ol>`
        : `<p class="muted">No articles in this collection yet.</p>`;

      return `
        <article class="surface-card collection-card" data-collection-id="${escapeHtml(col.collectionId)}">
          <div class="modal-header">
            <div>
              <h4>${escapeHtml(col.name)} <span class="status-pill">${escapeHtml(col.articleCount || 0)} stories &bull; ${escapeHtml(col.totalReadingMinutes || 0)} min</span></h4>
              ${col.description ? `<p class="news-meta">${escapeHtml(col.description)}</p>` : ""}
            </div>
            <div class="card-actions">
              <button type="button" class="btn btn-sm ${col.isPublic ? "btn-active" : "btn-secondary"}" data-col-toggle-public="${escapeHtml(col.collectionId)}" data-next-public="${String(!col.isPublic)}">
                ${col.isPublic ? "Public" : "Private"}
              </button>
              <a class="btn btn-sm btn-secondary" href="/api/v1/collections/${encodeURIComponent(col.collectionId)}/export?format=md&userId=${encodeURIComponent(userId)}" download>MD</a>
              <a class="btn btn-sm btn-secondary" href="/api/v1/collections/${encodeURIComponent(col.collectionId)}/export?format=pdf&userId=${encodeURIComponent(userId)}" download>PDF</a>
              <button type="button" class="btn btn-sm btn-danger" data-col-delete="${escapeHtml(col.collectionId)}">Delete</button>
            </div>
          </div>
          ${col.isPublic
            ? `<div class="news-meta">Public share link: <a href="${escapeHtml(shareUrl)}">${escapeHtml(shareUrl)}</a></div>`
            : `<div class="news-meta">Private collection (only visible to you)</div>`}
          <form class="comment-form collection-add-form" data-add-to-col="${escapeHtml(col.collectionId)}">
            <select name="newsId" aria-label="Choose article to add to collection">
              ${catalogOptions}
            </select>
            <button type="submit" class="btn btn-sm btn-primary">+ Add</button>
          </form>
          ${itemsHtml}
        </article>
      `;
    })
    .join("");

  wireCollectionInteractions(container);
}

function wireCollectionInteractions(container) {
  const userId = appState.currentUserId;

  for (const form of container.querySelectorAll("[data-add-to-col]")) {
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const collectionId = form.dataset.addToCol;
      const newsId = form.querySelector('select[name="newsId"]')?.value;
      if (!newsId) return;
      try {
        await api.addArticleToCollection(collectionId, { userId, newsId });
        showToast("Added article to collection", "success");
        await loadReadingVaultExtras();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  for (const btn of container.querySelectorAll("[data-col-toggle-public]")) {
    btn.addEventListener("click", async () => {
      try {
        const isPublic = btn.dataset.nextPublic === "true";
        await api.updateCollection(btn.dataset.colTogglePublic, { userId, isPublic });
        showToast(isPublic ? "Collection is now public with shareable slug" : "Collection set to private", "info");
        await loadReadingVaultExtras();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  for (const btn of container.querySelectorAll("[data-col-delete]")) {
    btn.addEventListener("click", async () => {
      try {
        await api.deleteCollection(btn.dataset.colDelete, userId);
        showToast("Collection deleted", "info");
        await loadReadingVaultExtras();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  for (const btn of container.querySelectorAll("[data-col-remove]")) {
    btn.addEventListener("click", async () => {
      try {
        await api.removeArticleFromCollection(btn.dataset.colRemove, btn.dataset.newsId, userId);
        showToast("Removed article from collection", "info");
        await loadReadingVaultExtras();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  for (const btn of container.querySelectorAll("[data-col-reader]")) {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.colReader;
      const art = findArticleById(id) || (await api.getNewsById(id).catch(() => null));
      if (art) openReaderMode(art);
    });
  }

  for (const btn of container.querySelectorAll("[data-col-share]")) {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.colShare;
      const art = findArticleById(id) || (await api.getNewsById(id).catch(() => null));
      if (art) openShareCardModal(art);
    });
  }

  // HTML5 Drag-and-Drop Reordering
  for (const item of container.querySelectorAll(".collection-drag-item")) {
    item.addEventListener("dragstart", () => {
      draggedNewsId = item.dataset.newsId || "";
      draggedCollectionId = item.dataset.collectionId || "";
      item.classList.add("is-dragging");
    });

    item.addEventListener("dragend", () => {
      item.classList.remove("is-dragging");
    });

    item.addEventListener("dragover", e => {
      if (item.dataset.collectionId === draggedCollectionId) {
        e.preventDefault();
      }
    });

    item.addEventListener("drop", async e => {
      e.preventDefault();
      const targetColId = item.dataset.collectionId;
      const targetNewsId = item.dataset.newsId;
      if (!draggedNewsId || draggedCollectionId !== targetColId || draggedNewsId === targetNewsId) return;

      const listEl = item.closest(".collection-drop-list");
      const currentOrder = [...listEl.querySelectorAll(".collection-drag-item")].map(el => el.dataset.newsId);
      const fromIdx = currentOrder.indexOf(draggedNewsId);
      const toIdx = currentOrder.indexOf(targetNewsId);
      if (fromIdx === -1 || toIdx === -1) return;

      currentOrder.splice(fromIdx, 1);
      currentOrder.splice(toIdx, 0, draggedNewsId);

      try {
        await api.reorderCollectionItems(targetColId, { userId, orderedNewsIds: currentOrder });
        showToast("Collection order updated", "success");
        await loadReadingVaultExtras();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }
}

export function initCollectionsForm() {
  document.getElementById("createCollectionForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!appState.currentUserId) return;
    const nameEl = document.getElementById("newCollectionName");
    const descEl = document.getElementById("newCollectionDesc");
    const pubEl = document.getElementById("newCollectionPublic");
    const name = (nameEl?.value || "").trim();
    if (name.length < 2) {
      showToast("Collection name must be at least 2 characters", "error");
      return;
    }

    try {
      await api.createCollection({
        userId: appState.currentUserId,
        name,
        description: (descEl?.value || "").trim(),
        isPublic: Boolean(pubEl?.checked)
      });
      e.currentTarget.reset();
      showToast(`Created collection "${name}"`, "success");
      await loadReadingVaultExtras();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

/**
 * Open a shared public collection by slug (/?collection=<slug>).
 */
export async function openPublicCollectionModal(slug) {
  const modal = document.getElementById("publicCollectionModal");
  const titleEl = document.getElementById("publicCollectionTitle");
  const bodyEl = document.getElementById("publicCollectionBody");
  if (!modal || !bodyEl || !slug) return;

  titleEl.textContent = "Shared Collection";
  bodyEl.innerHTML = `<p class="muted">Loading public collection...</p>`;
  if (!modal.open) modal.showModal();

  try {
    const col = await api.getPublicCollection(slug);
    titleEl.textContent = col.name;
    bodyEl.innerHTML = `
      <p class="muted">Curated by <strong>${escapeHtml(col.curatorName)}</strong> &bull; ${escapeHtml(col.articleCount)} stories &bull; ${escapeHtml(col.totalReadingMinutes)} min total reading</p>
      ${col.description ? `<p>${escapeHtml(col.description)}</p>` : ""}
      <ol class="timeline-list">
        ${(col.articles || [])
          .map(
            (art, idx) => `
            <li class="timeline-item">
              <div>
                <strong>${escapeHtml(idx + 1)}. ${escapeHtml(art.title)}</strong>
                <div class="news-meta">${escapeHtml(art.source)} &bull; ${escapeHtml(art.estimatedReadingMinutes)} min read</div>
              </div>
              <button type="button" class="btn btn-sm btn-secondary" data-pub-reader="${escapeHtml(art.newsId)}">Read</button>
            </li>
          `
          )
          .join("")}
      </ol>
    `;

    for (const btn of bodyEl.querySelectorAll("[data-pub-reader]")) {
      btn.addEventListener("click", async () => {
        modal.close();
        const art = (col.articles || []).find(a => a.newsId === btn.dataset.pubReader);
        if (art) openReaderMode(art);
      });
    }
  } catch (err) {
    bodyEl.innerHTML = `<p class="muted">${escapeHtml(err.message || "Public collection not found")}</p>`;
  }
}
