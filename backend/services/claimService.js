import { extractEntitiesRuleBased } from "./entityService.js";

const NUMBER_PATTERN =
  /\b\d+(?:[.,]\d+)?\s*(?:%|percent|billion|million|thousand|crore|lakh|km|mw|gw|years?|months?|days?|hours?|points?|rupees?|dollars?|rs\.?|usd|light-years?)?\b/i;

const QUOTE_PATTERN =
  /(?:["“”'][^"“”']{6,}["“”']|\b(?:said|stated|announced|claimed|confirmed|warned|reported|according to|testified|revealed|argued|told reporters)\b)/i;

const SUPERLATIVE_PATTERN =
  /\b(?:most|least|largest|smallest|fastest|slowest|highest|lowest|biggest|worst|best|first|only|record|all-time|unprecedented|100%|never|always|mandatory|every|historic|miracle|guaranteed|completely|zero-emission)\b/i;

const PROPER_ENTITY_PATTERN =
  /\b(?:[A-Z]{2,6}|(?:Dr\.|Prof\.|PM|CM|Minister|President|CEO)\s+[A-Z][a-z]+|[A-Z][a-z]+\s+[A-Z][a-z]+)\b/;

function splitIntoSentences(text = "") {
  return String(text || "")
    .replace(/\r?\n+/g, ". ")
    .split(/(?<=[.!?])\s+/)
    .map(s => s.replace(/\s+/g, " ").trim())
    .filter(s => s.length >= 20 && s.length <= 420);
}

/**
 * Evaluate a single sentence for checkable claim signals:
 * numbers, quotes/attributions, named entities, and superlatives.
 */
export function evaluateClaimSignals(sentence = "", knownEntityNames = []) {
  const clean = String(sentence || "").trim();
  if (clean.length < 20) return { signals: [], score: 0 };

  const signals = [];
  let score = 0;

  if (NUMBER_PATTERN.test(clean) && /\d/.test(clean)) {
    signals.push("numbers");
    score += 32;
  }

  if (QUOTE_PATTERN.test(clean)) {
    signals.push("quotes");
    score += 28;
  }

  const lower = clean.toLowerCase();
  const hasKnownEntity = knownEntityNames.some(name => name.length >= 2 && lower.includes(name));
  // Check for mid-sentence capitalized proper nouns or acronyms as fallback entity signal
  const midSentence = clean.slice(clean.indexOf(" ") + 1);
  if (hasKnownEntity || PROPER_ENTITY_PATTERN.test(midSentence)) {
    signals.push("namedEntities");
    score += 24;
  }

  if (SUPERLATIVE_PATTERN.test(clean)) {
    signals.push("superlatives");
    score += 24;
  }

  // Bonus when multiple signals combine in one sentence
  if (signals.length >= 2) {
    score += 12;
  }

  return {
    signals,
    score: Math.min(100, score)
  };
}

/**
 * Extract checkable factual claims from an article's title, description, and body.
 */
export function extractCheckableClaims(article = {}, { maxClaims = 6 } = {}) {
  const entities =
    Array.isArray(article.entities) && article.entities.length > 0
      ? article.entities
      : extractEntitiesRuleBased(article);

  const knownEntityNames = entities
    .map(e => String(e?.normalized || e?.name || "").trim().toLowerCase())
    .filter(Boolean);

  const rawCandidates = [
    ...(article.title ? [String(article.title).trim()] : []),
    ...splitIntoSentences(article.description || ""),
    ...splitIntoSentences(article.content || "")
  ];

  const seen = new Set();
  const scored = [];

  for (const sentence of rawCandidates) {
    const clean = sentence.replace(/\s+/g, " ").trim();
    const norm = clean.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!clean || clean.length < 20 || seen.has(norm)) continue;
    seen.add(norm);

    const { signals, score } = evaluateClaimSignals(clean, knownEntityNames);
    if (signals.length === 0) continue;

    scored.push({
      text: clean,
      signals,
      checkabilityScore: score
    });
  }

  scored.sort(
    (a, b) =>
      b.checkabilityScore - a.checkabilityScore ||
      b.signals.length - a.signals.length ||
      b.text.length - a.text.length
  );

  return scored.slice(0, maxClaims).map((item, idx) => ({
    claimId: `CLM-${idx + 1}`,
    ...item
  }));
}
