/**
 * WCAG 2.2 AA Keyboard Shortcuts, Focus Management, and Screen-Reader Announcements.
 * Pure `handleKeyboardShortcut()` is exported for deterministic Node unit testing.
 */

export const KEY_SHORTCUTS = [
  { key: "j", description: "Navigate to next article card" },
  { key: "k", description: "Navigate to previous article card" },
  { key: "s", description: "Save / bookmark currently focused article" },
  { key: "o / Enter", description: "Open Reader Mode for focused article" },
  { key: "/", description: "Jump to Explore and focus search input" },
  { key: "?", description: "Open this Keyboard Shortcuts help dialog" },
  { key: "Esc", description: "Close open dialog" }
];

export function announceToScreenReader(message) {
  if (typeof document === "undefined") return;
  const announcer = document.getElementById("liveAnnouncer");
  if (!announcer || !message) return;
  announcer.textContent = "";
  setTimeout(() => {
    announcer.textContent = String(message);
  }, 25);
}

export function isEditableTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (typeof target.matches === "function" && target.matches("input, textarea, select, [contenteditable]")) {
    return true;
  }
  return false;
}

/**
 * Pure keyboard shortcut dispatcher suitable for both browser listeners and unit tests.
 * Returns the handled action name or null when ignored.
 */
export function handleKeyboardShortcut(event, handlers = {}) {
  if (!event) return null;
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isEditableTarget(event.target)) return null;

  const modalOpen = typeof handlers.isModalOpen === "function" ? handlers.isModalOpen() : false;
  if (modalOpen) return null;

  const key = event.key;

  if (key === "j") {
    event.preventDefault?.();
    handlers.onNextCard?.();
    return "next";
  }

  if (key === "k") {
    event.preventDefault?.();
    handlers.onPrevCard?.();
    return "prev";
  }

  if (key === "s") {
    event.preventDefault?.();
    handlers.onSaveActive?.();
    return "save";
  }

  if (key === "o") {
    event.preventDefault?.();
    handlers.onOpenActive?.();
    return "open";
  }

  if (key === "/") {
    event.preventDefault?.();
    handlers.onSearch?.();
    return "search";
  }

  if (key === "?" || (key === "/" && event.shiftKey)) {
    event.preventDefault?.();
    handlers.onHelp?.();
    return "help";
  }

  return null;
}

export function openShortcutsHelpModal() {
  const modal = document.getElementById("shortcutsHelpModal");
  if (modal && !modal.open) {
    modal.showModal();
  }
}

/**
 * Restore focus cleanly to the triggering control whenever any native <dialog> closes (WCAG 2.2 AA).
 */
export function initDialogFocusRestore() {
  const returnFocusMap = new WeakMap();

  for (const dialog of document.querySelectorAll("dialog")) {
    const origShowModal = dialog.showModal?.bind(dialog);
    if (origShowModal) {
      dialog.showModal = () => {
        if (document.activeElement && document.activeElement !== document.body) {
          returnFocusMap.set(dialog, document.activeElement);
        }
        origShowModal();
      };
    }

    dialog.addEventListener("close", () => {
      const prev = returnFocusMap.get(dialog);
      if (prev && typeof prev.focus === "function" && document.contains(prev)) {
        prev.focus();
      }
      returnFocusMap.delete(dialog);
    });
  }
}

/**
 * Wire global keyboard shortcuts (j/k navigate, s save, o open, / search, ? help) to the active news grid.
 */
export function initKeyboardShortcuts({ onSaveNews, onOpenNews, onFocusSearch } = {}) {
  let focusedIndex = -1;

  const getVisibleCards = () => {
    const activePanel = document.querySelector('[role="tabpanel"]:not([hidden])');
    if (!activePanel) return [];
    return [...activePanel.querySelectorAll(".news-card[data-news-id]")];
  };

  const focusCardAt = nextIndex => {
    const cards = getVisibleCards();
    if (!cards.length) return;

    for (const c of document.querySelectorAll(".news-card.is-kb-focused")) {
      c.classList.remove("is-kb-focused");
    }

    focusedIndex = Math.max(0, Math.min(cards.length - 1, nextIndex));
    const card = cards[focusedIndex];
    card.classList.add("is-kb-focused");
    card.setAttribute("tabindex", "-1");
    card.focus({ preventScroll: true });

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    card.scrollIntoView?.({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "center"
    });

    const title = card.querySelector("h3")?.textContent?.trim() || "Article";
    announceToScreenReader(`Focused article ${focusedIndex + 1} of ${cards.length}: ${title}`);
  };

  const getFocusedNewsId = () => {
    const active = document.querySelector(".news-card.is-kb-focused");
    if (active?.dataset?.newsId) return active.dataset.newsId;
    const cards = getVisibleCards();
    return cards[0]?.dataset?.newsId || "";
  };

  document.addEventListener("keydown", event => {
    handleKeyboardShortcut(event, {
      isModalOpen: () => Boolean(document.querySelector("dialog[open]")),
      onNextCard: () => focusCardAt(focusedIndex + 1),
      onPrevCard: () => focusCardAt(focusedIndex <= 0 ? 0 : focusedIndex - 1),
      onSaveActive: () => {
        const newsId = getFocusedNewsId();
        if (newsId) {
          announceToScreenReader("Toggling bookmark for focused article");
          onSaveNews?.(newsId);
        }
      },
      onOpenActive: () => {
        const newsId = getFocusedNewsId();
        if (newsId) onOpenNews?.(newsId);
      },
      onSearch: () => onFocusSearch?.(),
      onHelp: () => openShortcutsHelpModal()
    });
  });

  document.getElementById("shortcutsHelpBtn")?.addEventListener("click", openShortcutsHelpModal);
}
