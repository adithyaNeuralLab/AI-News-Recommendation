const STORAGE_KEY = "color-scheme";
const CONTRAST_KEY = "a11y-high-contrast";
const DYSLEXIA_KEY = "a11y-dyslexia-font";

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

export function isHighContrastEnabled() {
  return document.documentElement.getAttribute("data-contrast") === "high";
}

export function setHighContrast(enabled) {
  const active = Boolean(enabled);
  if (active) {
    document.documentElement.setAttribute("data-contrast", "high");
  } else {
    document.documentElement.removeAttribute("data-contrast");
  }
  try {
    localStorage.setItem(CONTRAST_KEY, String(active));
  } catch {
    // Ignore storage errors
  }
  const btn = document.getElementById("highContrastToggleBtn");
  if (btn) {
    btn.setAttribute("aria-pressed", String(active));
    btn.classList.toggle("btn-active", active);
  }
  return active;
}

export function isDyslexiaFontEnabled() {
  return document.documentElement.getAttribute("data-dyslexia-font") === "true";
}

export function setDyslexiaFont(enabled) {
  const active = Boolean(enabled);
  if (active) {
    document.documentElement.setAttribute("data-dyslexia-font", "true");
  } else {
    document.documentElement.removeAttribute("data-dyslexia-font");
  }
  try {
    localStorage.setItem(DYSLEXIA_KEY, String(active));
  } catch {
    // Ignore storage errors
  }
  const btn = document.getElementById("dyslexiaFontToggleBtn");
  if (btn) {
    btn.setAttribute("aria-pressed", String(active));
    btn.classList.toggle("btn-active", active);
  }
  return active;
}

export function initThemeSync() {
  setHighContrast(isHighContrastEnabled());
  setDyslexiaFont(isDyslexiaFontEnabled());

  window.addEventListener("storage", event => {
    if (event.key === STORAGE_KEY) {
      const next = event.newValue === "light" || event.newValue === "dark"
        ? event.newValue
        : "system";
      applyThemePreference(next);
    } else if (event.key === CONTRAST_KEY) {
      setHighContrast(event.newValue === "true");
    } else if (event.key === DYSLEXIA_KEY) {
      setDyslexiaFont(event.newValue === "true");
    }
  });
}
