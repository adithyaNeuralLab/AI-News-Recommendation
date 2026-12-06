const toastRegion = document.getElementById("toastRegion");
const liveAnnouncer = document.getElementById("liveAnnouncer");

const supportsPopover = Object.hasOwn(HTMLElement.prototype, "popover");

function announce(message) {
  if ("ariaNotify" in document && typeof document.ariaNotify === "function") {
    document.ariaNotify(message);
    return;
  }
  if (liveAnnouncer) {
    liveAnnouncer.textContent = "";
    requestAnimationFrame(() => {
      liveAnnouncer.textContent = message;
    });
  }
}

function anyModalOpen() {
  return Boolean(document.querySelector("dialog[open]"));
}

/**
 * Display an accessible toast notification using popover="manual" with focus-aware auto-dismiss.
 */
export function showToast(message, variant = "info", durationMs = 3500) {
  announce(message);

  if (anyModalOpen() || !toastRegion) return;

  const toast = document.createElement("div");
  toast.className = "toast-item";
  toast.dataset.variant = variant;
  toast.setAttribute("popover", "manual");

  const text = document.createElement("span");
  text.textContent = message;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "btn btn-ghost btn-sm";
  closeBtn.textContent = "Close";
  closeBtn.setAttribute("aria-label", `Dismiss notification: ${message}`);

  const toastId = `toast-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  toast.id = toastId;
  closeBtn.setAttribute("popovertarget", toastId);
  closeBtn.setAttribute("popovertargetaction", "hide");

  toast.append(text, closeBtn);
  toastRegion.append(toast);

  if (supportsPopover && typeof toast.showPopover === "function") {
    toast.showPopover();
  } else {
    toast.classList.add(":popover-open");
  }

  let timerId = null;

  function dismiss() {
    if (timerId) clearTimeout(timerId);
    if (supportsPopover && typeof toast.hidePopover === "function" && toast.matches(":popover-open")) {
      toast.hidePopover();
    }
    toast.remove();
  }

  function scheduleDismiss() {
    if (timerId) clearTimeout(timerId);
    timerId = setTimeout(() => {
      if (toast.matches(":focus-within") || toast.matches(":hover")) {
        scheduleDismiss();
        return;
      }
      dismiss();
    }, durationMs);
  }

  closeBtn.addEventListener("click", dismiss);
  toast.addEventListener("focusout", () => scheduleDismiss());
  scheduleDismiss();
}
