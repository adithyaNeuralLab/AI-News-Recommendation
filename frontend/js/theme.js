const STORAGE_KEY = "color-scheme";

function getSystemScheme() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function getStoredThemePreference() {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    return val === "light" || val === "dark" ? val : "system";
  } catch {
    return "system";
  }
}

export function applyThemePreference(choice) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (!meta) return;

  if (choice === "light" || choice === "dark") {
    meta.setAttribute("content", choice);
    try {
      localStorage.setItem(STORAGE_KEY, choice);
    } catch {
      // Ignore storage errors
    }
  } else {
    meta.setAttribute("content", "light dark");
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

export function toggleQuickTheme() {
  const stored = getStoredThemePreference();
  const rendered = stored === "system" ? getSystemScheme() : stored;
  const target = rendered === "dark" ? "light" : "dark";
  const systemScheme = getSystemScheme();

  if (target === systemScheme) {
    applyThemePreference("system");
    return "system";
  }
  applyThemePreference(target);
  return target;
}

export function initThemeSync() {
  window.addEventListener("storage", event => {
    if (event.key !== STORAGE_KEY) return;
    const next = event.newValue === "light" || event.newValue === "dark"
      ? event.newValue
      : "system";
    applyThemePreference(next);
  });
}
