export const SUPPORTED_UI_LOCALES = ["en", "kn", "hi", "ta", "te", "mr", "bn"];

const STORAGE_KEY = "ai-newshub-ui-lang";
const loadedBundles = new Map();
let activeLocale = "en";
let fallbackBundle = {};

async function loadLocaleJson(lang) {
  const safe = SUPPORTED_UI_LOCALES.includes(lang) ? lang : "en";
  if (loadedBundles.has(safe)) return loadedBundles.get(safe);

  const res = await fetch(`/js/i18n/${safe}.json`, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`Unable to load locale ${safe}`);
  const data = await res.json();
  loadedBundles.set(safe, data);
  return data;
}

export function getUiLanguage() {
  return activeLocale;
}

/**
 * Translate a UI key using the currently active locale with English fallback and optional {var} interpolation.
 */
export function t(key, vars = {}) {
  const bundle = loadedBundles.get(activeLocale) || fallbackBundle;
  let template = bundle[key] ?? fallbackBundle[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    template = template.replaceAll(`{${k}}`, String(v));
  }
  return template;
}

/**
 * Apply translations to all DOM elements annotated with data-i18n / data-i18n-placeholder.
 */
export function applyTranslations(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) {
    const key = el.dataset.i18n;
    if (!key) continue;
    const translated = t(key);
    if (translated) el.textContent = translated;
  }

  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) {
    const key = el.dataset.i18nPlaceholder;
    if (!key) continue;
    const translated = t(key);
    if (translated) el.setAttribute("placeholder", translated);
  }
}

export async function setUiLanguage(lang) {
  const safe = SUPPORTED_UI_LOCALES.includes(lang) ? lang : "en";
  try {
    if (!loadedBundles.has("en")) {
      fallbackBundle = await loadLocaleJson("en");
    }
    await loadLocaleJson(safe);
    activeLocale = safe;
    document.documentElement.lang = safe;
    try {
      localStorage.setItem(STORAGE_KEY, safe);
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
    const select = document.getElementById("uiLangSelect");
    if (select && select.value !== safe) select.value = safe;
    applyTranslations();
  } catch {
    // Keep previous locale if network/cache fetch fails
  }
  return activeLocale;
}

export async function initI18n() {
  let saved = "en";
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && SUPPORTED_UI_LOCALES.includes(stored)) saved = stored;
  } catch {
    // Ignore storage errors
  }

  await setUiLanguage(saved);

  const select = document.getElementById("uiLangSelect");
  if (select) {
    select.value = activeLocale;
    select.addEventListener("change", e => {
      setUiLanguage(e.target.value);
    });
  }
}
