const CACHE_KEY = "ai_newshub_feature_flags";
let activeFlags = {};
let flagDetails = [];

function loadCachedFlags() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") {
      activeFlags = parsed;
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Fetch and cache evaluated feature flags for the current reader.
 */
export async function initFeatureFlags(userId = "") {
  loadCachedFlags();
  try {
    const qs = userId ? `?userId=${encodeURIComponent(userId)}` : "";
    const res = await fetch(`/api/v1/flags/evaluate${qs}`, { credentials: "same-origin" });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.flags === "object") {
        activeFlags = { ...data.flags };
        flagDetails = Array.isArray(data.details) ? data.details : [];
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(activeFlags));
        } catch {
          // Ignore quota errors
        }
      }
    }
  } catch {
    // Offline fallback uses cached flags
  }
  return { ...activeFlags };
}

/**
 * Tiny client helper to check whether a feature flag is enabled for the active user.
 */
export function isEnabled(flagKey, defaultValue = false) {
  const cleanKey = String(flagKey || "").trim().toLowerCase();
  if (!cleanKey) return Boolean(defaultValue);
  if (Object.prototype.hasOwnProperty.call(activeFlags, cleanKey)) {
    return Boolean(activeFlags[cleanKey]);
  }
  return Boolean(defaultValue);
}

export function getFeatureFlags() {
  return { flags: { ...activeFlags }, details: [...flagDetails] };
}
