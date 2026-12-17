import News from "../models/News.js";
import { escapeRegExp } from "../middleware/validate.js";
import { llmClient } from "./llm/llmClient.js";
import {
  INJECTION_DEFENSE_SYSTEM_RULE,
  wrapUntrustedArticle
} from "./llm/promptGuard.js";

const VALID_ENTITY_TYPES = new Set(["PERSON", "ORG", "LOCATION", "EVENT"]);

export const INDIA_STATES = [
  { name: "Karnataka", aliases: ["karnataka"], lat: 15.3173, lng: 75.7139 },
  { name: "Maharashtra", aliases: ["maharashtra"], lat: 19.7515, lng: 75.7139 },
  { name: "Tamil Nadu", aliases: ["tamil nadu", "tamilnadu"], lat: 11.1271, lng: 78.6569 },
  { name: "Kerala", aliases: ["kerala"], lat: 10.8505, lng: 76.2711 },
  { name: "Telangana", aliases: ["telangana"], lat: 18.1124, lng: 79.0193 },
  { name: "Andhra Pradesh", aliases: ["andhra pradesh"], lat: 15.9129, lng: 79.74 },
  { name: "Delhi", aliases: ["delhi", "ncr", "delhi ncr"], lat: 28.7041, lng: 77.1025 },
  { name: "Gujarat", aliases: ["gujarat"], lat: 22.2587, lng: 71.1924 },
  { name: "West Bengal", aliases: ["west bengal"], lat: 22.9868, lng: 87.855 },
  { name: "Uttar Pradesh", aliases: ["uttar pradesh"], lat: 26.8467, lng: 80.9462 },
  { name: "Rajasthan", aliases: ["rajasthan"], lat: 27.0238, lng: 74.2179 },
  { name: "Madhya Pradesh", aliases: ["madhya pradesh"], lat: 22.9734, lng: 78.6569 },
  { name: "Punjab", aliases: ["punjab"], lat: 31.1471, lng: 75.3412 },
  { name: "Haryana", aliases: ["haryana"], lat: 29.0588, lng: 76.0856 },
  { name: "Bihar", aliases: ["bihar"], lat: 25.0961, lng: 85.3131 },
  { name: "Odisha", aliases: ["odisha", "orissa"], lat: 20.9517, lng: 85.0985 },
  { name: "Assam", aliases: ["assam"], lat: 26.2006, lng: 92.9376 },
  { name: "Goa", aliases: ["goa"], lat: 15.2993, lng: 74.124 },
  { name: "Jharkhand", aliases: ["jharkhand"], lat: 23.6102, lng: 85.2799 },
  { name: "Chhattisgarh", aliases: ["chhattisgarh"], lat: 21.2787, lng: 81.8661 },
  { name: "Uttarakhand", aliases: ["uttarakhand"], lat: 30.0668, lng: 79.0193 },
  { name: "Himachal Pradesh", aliases: ["himachal pradesh"], lat: 31.1048, lng: 77.1734 },
  { name: "Jammu and Kashmir", aliases: ["jammu and kashmir", "kashmir", "jammu"], lat: 33.7782, lng: 76.5762 },
  { name: "Chandigarh", aliases: ["chandigarh"], lat: 30.7333, lng: 76.7794 },
  { name: "Puducherry", aliases: ["puducherry", "pondicherry"], lat: 11.9416, lng: 79.8083 }
];

export const INDIA_CITIES = [
  // Karnataka focus cities
  { city: "Bengaluru", state: "Karnataka", aliases: ["bengaluru", "bangalore", "blr"], lat: 12.9716, lng: 77.5946 },
  { city: "Mysuru", state: "Karnataka", aliases: ["mysuru", "mysore"], lat: 12.2958, lng: 76.6394 },
  { city: "Mangaluru", state: "Karnataka", aliases: ["mangaluru", "mangalore"], lat: 12.9141, lng: 74.856 },
  { city: "Hubballi", state: "Karnataka", aliases: ["hubballi", "hubli", "hubballi-dharwad", "dharwad"], lat: 15.3647, lng: 75.124 },
  { city: "Belagavi", state: "Karnataka", aliases: ["belagavi", "belgaum"], lat: 15.8497, lng: 74.4977 },
  { city: "Kalaburagi", state: "Karnataka", aliases: ["kalaburagi", "gulbarga"], lat: 17.3297, lng: 76.8343 },
  { city: "Shivamogga", state: "Karnataka", aliases: ["shivamogga", "shimoga"], lat: 13.9299, lng: 75.5681 },
  { city: "Udupi", state: "Karnataka", aliases: ["udupi", "manipal"], lat: 13.3409, lng: 74.7421 },
  { city: "Tumakuru", state: "Karnataka", aliases: ["tumakuru", "tumkur"], lat: 13.3379, lng: 77.1173 },
  { city: "Ballari", state: "Karnataka", aliases: ["ballari", "bellary"], lat: 15.1394, lng: 76.9214 },
  { city: "Davangere", state: "Karnataka", aliases: ["davangere"], lat: 14.4644, lng: 75.9218 },

  // Major Indian metro & regional cities
  { city: "Mumbai", state: "Maharashtra", aliases: ["mumbai", "bombay"], lat: 19.076, lng: 72.8777 },
  { city: "Pune", state: "Maharashtra", aliases: ["pune"], lat: 18.5204, lng: 73.8567 },
  { city: "Nagpur", state: "Maharashtra", aliases: ["nagpur"], lat: 21.1458, lng: 79.0882 },
  { city: "New Delhi", state: "Delhi", aliases: ["new delhi"], lat: 28.6139, lng: 77.209 },
  { city: "Chennai", state: "Tamil Nadu", aliases: ["chennai", "madras"], lat: 13.0827, lng: 80.2707 },
  { city: "Coimbatore", state: "Tamil Nadu", aliases: ["coimbatore"], lat: 11.0168, lng: 76.9558 },
  { city: "Madurai", state: "Tamil Nadu", aliases: ["madurai"], lat: 9.9252, lng: 78.1198 },
  { city: "Hyderabad", state: "Telangana", aliases: ["hyderabad"], lat: 17.385, lng: 78.4867 },
  { city: "Visakhapatnam", state: "Andhra Pradesh", aliases: ["visakhapatnam", "vizag"], lat: 17.6868, lng: 83.2185 },
  { city: "Vijayawada", state: "Andhra Pradesh", aliases: ["vijayawada"], lat: 16.5062, lng: 80.648 },
  { city: "Kochi", state: "Kerala", aliases: ["kochi", "cochin"], lat: 9.9312, lng: 76.2673 },
  { city: "Thiruvananthapuram", state: "Kerala", aliases: ["thiruvananthapuram", "trivandrum"], lat: 8.5241, lng: 76.9366 },
  { city: "Kolkata", state: "West Bengal", aliases: ["kolkata", "calcutta"], lat: 22.5726, lng: 88.3639 },
  { city: "Ahmedabad", state: "Gujarat", aliases: ["ahmedabad"], lat: 23.0225, lng: 72.5714 },
  { city: "Surat", state: "Gujarat", aliases: ["surat"], lat: 21.1702, lng: 72.8311 },
  { city: "Jaipur", state: "Rajasthan", aliases: ["jaipur"], lat: 26.9124, lng: 75.7873 },
  { city: "Lucknow", state: "Uttar Pradesh", aliases: ["lucknow"], lat: 26.8467, lng: 80.9462 },
  { city: "Noida", state: "Uttar Pradesh", aliases: ["noida"], lat: 28.5355, lng: 77.391 },
  { city: "Gurugram", state: "Haryana", aliases: ["gurugram", "gurgaon"], lat: 28.4595, lng: 77.0266 },
  { city: "Indore", state: "Madhya Pradesh", aliases: ["indore"], lat: 22.7196, lng: 75.8577 },
  { city: "Bhopal", state: "Madhya Pradesh", aliases: ["bhopal"], lat: 23.2599, lng: 77.4126 },
  { city: "Patna", state: "Bihar", aliases: ["patna"], lat: 25.5941, lng: 85.1376 },
  { city: "Bhubaneswar", state: "Odisha", aliases: ["bhubaneswar"], lat: 20.2961, lng: 85.8245 },
  { city: "Guwahati", state: "Assam", aliases: ["guwahati"], lat: 26.1445, lng: 91.7362 },
  { city: "Panaji", state: "Goa", aliases: ["panaji", "panjim"], lat: 15.4909, lng: 73.8278 }
];

const GLOBAL_LOCATIONS = [
  { name: "India", country: "India", aliases: ["india", "indian"], lat: 20.5937, lng: 78.9629 },
  { name: "United States", country: "United States", aliases: ["united states", "usa"], lat: 37.0902, lng: -95.7129 },
  { name: "United Kingdom", country: "United Kingdom", aliases: ["united kingdom", "britain"], lat: 55.3781, lng: -3.436 },
  { name: "Europe", country: "Europe", aliases: ["europe", "european"], lat: 54.526, lng: 15.2551 },
  { name: "London", country: "United Kingdom", city: "London", aliases: ["london"], lat: 51.5072, lng: -0.1276 },
  { name: "San Francisco", country: "United States", city: "San Francisco", aliases: ["san francisco", "silicon valley"], lat: 37.7749, lng: -122.4194 },
  { name: "New York", country: "United States", city: "New York", aliases: ["new york"], lat: 40.7128, lng: -74.006 },
  { name: "Singapore", country: "Singapore", city: "Singapore", aliases: ["singapore"], lat: 1.3521, lng: 103.8198 },
  { name: "Tokyo", country: "Japan", city: "Tokyo", aliases: ["tokyo"], lat: 35.6762, lng: 139.6503 }
];

const ORG_GAZETTEER = [
  "ISRO", "NASA", "WHO", "RBI", "SEBI", "NITI Aayog", "DRDO", "BCCI", "UEFA", "FIFA", "ICC",
  "OpenAI", "Google", "DeepMind", "Microsoft", "Meta", "Apple", "Amazon", "NVIDIA", "MongoDB",
  "Infosys", "TCS", "Wipro", "Reliance", "Tata", "HAL", "IISc", "IIT", "MIT", "BMRCL",
  "Namma Metro", "BMTC", "KSRTC", "BESCOM", "IMF", "World Bank", "Tech Chronicle",
  "Cloud Weekly", "Science Daily", "Business Today", "Sports Express", "Medical Horizon"
];

const EVENT_GAZETTEER = [
  "Champions League", "World Cup", "IPL", "Olympics", "G20", "COP29", "COP30",
  "Union Budget", "Karnataka Budget", "Bengaluru Tech Summit", "Mysuru Dasara",
  "Aero India", "International Cricket Series"
];

const SUBTOPIC_TAXONOMY = [
  { topic: "Generative AI", terms: ["ai", "llm", "open-weight", "reasoning", "model", "machine learning", "artificial intelligence", "generative", "inference"] },
  { topic: "Cloud & Vector Databases", terms: ["cloud", "mongodb", "vector", "database", "semantic", "analytics", "pipeline", "dashboard"] },
  { topic: "Semiconductors & Hardware", terms: ["semiconductor", "chip", "chips", "silicon", "edge computing", "hardware", "gpu"] },
  { topic: "Cybersecurity & Fintech", terms: ["cybersecurity", "zero-trust", "passkeys", "fintech", "security", "breach", "compliance", "csp"] },
  { topic: "Space & Astronomy", terms: ["exoplanet", "space", "astronomy", "astronomers", "observatory", "spectroscopy", "telescope", "isro", "nasa", "satellite"] },
  { topic: "Clean Energy & Grid Storage", terms: ["renewable", "sodium", "battery", "batteries", "solar", "wind", "microgrid", "grid storage", "clean-energy", "ev"] },
  { topic: "Clinical & Preventive Health", terms: ["clinical", "cardiac", "biomarker", "biomarkers", "vaccine", "medical", "hospital", "blood", "preventive", "health"] },
  { topic: "Sports Medicine & Fitness", terms: ["wearable", "sleep", "recovery", "endurance", "athletes", "overtraining", "fitness", "heart-rate"] },
  { topic: "International Cricket", terms: ["cricket", "bowling", "yorker", "batting", "stadium", "bcci", "wicket", "over"] },
  { topic: "European Football", terms: ["football", "champions league", "uefa", "quarterfinals", "knockout", "midfield", "goals", "soccer"] },
  { topic: "EdTech & Computer Science", terms: ["university", "coding", "curricula", "students", "algorithms", "education", "campus", "mentoring"] },
  { topic: "Supply Chain & Logistics", terms: ["supply chain", "supply chains", "logistics", "port", "warehouse", "warehouses", "trade", "inventory", "freight"] },
  { topic: "Venture Capital & Governance", terms: ["venture capital", "startup", "startups", "investment", "investors", "governance", "audit", "markets", "economy"] },
  { topic: "Urban Transit & Mobility", terms: ["metro", "commuters", "transit", "rail", "highway", "fuel", "petrol", "bus", "mobility", "airport", "corridor"] },
  { topic: "Karnataka Civic & Economy", terms: ["bengaluru", "mysuru", "mangaluru", "hubballi", "karnataka", "namma metro", "coastal", "iisc"] }
];

const TFIDF_STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "will",
  "have", "has", "had", "into", "about", "after", "before", "their", "they", "been",
  "over", "under", "than", "your", "you", "its", "new", "news", "more", "how", "why",
  "what", "when", "where", "which", "while", "also", "can", "could", "using", "used",
  "through", "between", "across", "during", "around", "said", "says", "report",
  "reported", "announced", "show", "shows", "across", "following", "being", "other",
  "such", "both", "each", "most", "some", "many", "first", "last", "next", "year",
  "years", "week", "weeks", "month", "today", "staff", "reporter", "desk", "general"
]);

const NON_PERSON_WORDS = new Set([
  "Staff", "Reporter", "News", "Desk", "Team", "Editorial", "Bureau", "Correspondent",
  "Breaking", "Live", "Update", "Tech", "Cloud", "Science", "Business", "Sports",
  "Medical", "Global", "Local", "National", "International", "State", "City", "Central",
  "Government", "Ministry", "Department", "University", "Institute", "Council", "Bank",
  "The", "This", "That", "While", "After", "Before", "During", "Across", "Under", "Over"
]);

function countPatternMatches(text, phrase) {
  const rx = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "gi");
  const matches = text.match(rx);
  return matches ? matches.length : 0;
}

function upsertEntity(map, { name, type, count = 1 }) {
  const cleanName = String(name || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (cleanName.length < 2 || !VALID_ENTITY_TYPES.has(type)) return;
  const normalized = cleanName.toLowerCase();
  const key = `${type}:${normalized}`;
  const existing = map.get(key);
  if (existing) {
    existing.count += count;
  } else {
    map.set(key, { name: cleanName, type, normalized, count });
  }
}

/**
 * Return the India-focused location catalog (states and cities) for Local News UI selectors.
 */
export function getIndiaLocationsCatalog() {
  const citiesByState = new Map();
  for (const state of INDIA_STATES) {
    citiesByState.set(state.name, []);
  }
  for (const city of INDIA_CITIES) {
    if (!citiesByState.has(city.state)) {
      citiesByState.set(city.state, []);
    }
    citiesByState.get(city.state).push({
      city: city.city,
      state: city.state,
      lat: city.lat,
      lng: city.lng
    });
  }

  return {
    country: "India",
    states: INDIA_STATES.map(s => ({
      state: s.name,
      lat: s.lat,
      lng: s.lng,
      cities: citiesByState.get(s.name) || []
    }))
  };
}

/**
 * Resolve primary geographic metadata { country, state, city, lat, lng } from article text
 * using the India-focused gazetteer first, then global locations.
 */
export function resolveGeoFromArticle(article = {}) {
  const titleText = String(article.title || "");
  const bodyText = `${article.description || ""} ${article.content || ""} ${(article.keywords || []).join(" ")}`;
  const fullText = `${titleText} ${bodyText}`;

  let bestCity = null;
  let bestCityScore = 0;

  for (const entry of INDIA_CITIES) {
    let score = 0;
    for (const alias of entry.aliases) {
      score += countPatternMatches(titleText, alias) * 3;
      score += countPatternMatches(bodyText, alias);
    }
    if (score > bestCityScore) {
      bestCityScore = score;
      bestCity = entry;
    }
  }

  if (bestCity) {
    return {
      country: "India",
      state: bestCity.state,
      city: bestCity.city,
      lat: bestCity.lat,
      lng: bestCity.lng
    };
  }

  let bestState = null;
  let bestStateScore = 0;
  for (const st of INDIA_STATES) {
    let score = 0;
    for (const alias of st.aliases) {
      score += countPatternMatches(titleText, alias) * 3;
      score += countPatternMatches(bodyText, alias);
    }
    if (score > bestStateScore) {
      bestStateScore = score;
      bestState = st;
    }
  }

  if (bestState) {
    return {
      country: "India",
      state: bestState.name,
      city: "",
      lat: bestState.lat,
      lng: bestState.lng
    };
  }

  let bestGlobal = null;
  let bestGlobalScore = 0;
  for (const loc of GLOBAL_LOCATIONS) {
    let score = 0;
    for (const alias of loc.aliases) {
      score += countPatternMatches(titleText, alias) * 3;
      score += countPatternMatches(fullText, alias);
    }
    if (score > bestGlobalScore) {
      bestGlobalScore = score;
      bestGlobal = loc;
    }
  }

  if (bestGlobal) {
    return {
      country: bestGlobal.country,
      state: "",
      city: bestGlobal.city || "",
      lat: bestGlobal.lat,
      lng: bestGlobal.lng
    };
  }

  return { country: "", state: "", city: "", lat: null, lng: null };
}

/**
 * Lightweight rule + India-gazetteer Named Entity extractor (PERSON, ORG, LOCATION, EVENT).
 */
export function extractEntitiesRuleBased(article = {}) {
  const title = String(article.title || "");
  const description = String(article.description || "");
  const content = String(article.content || "");
  const fullText = `${title}. ${description} ${content}`.trim();

  const entityMap = new Map();
  const knownLocationNames = new Set();
  const knownOrgNames = new Set();

  // 1. LOCATION via India cities, India states, and global gazetteer
  for (const entry of INDIA_CITIES) {
    let hits = 0;
    for (const alias of entry.aliases) {
      hits += countPatternMatches(fullText, alias);
    }
    if (hits > 0) {
      upsertEntity(entityMap, { name: entry.city, type: "LOCATION", count: hits });
      upsertEntity(entityMap, { name: entry.state, type: "LOCATION", count: 1 });
      knownLocationNames.add(entry.city.toLowerCase());
      knownLocationNames.add(entry.state.toLowerCase());
    }
  }

  for (const st of INDIA_STATES) {
    let hits = 0;
    for (const alias of st.aliases) {
      hits += countPatternMatches(fullText, alias);
    }
    if (hits > 0) {
      upsertEntity(entityMap, { name: st.name, type: "LOCATION", count: hits });
      knownLocationNames.add(st.name.toLowerCase());
    }
  }

  for (const loc of GLOBAL_LOCATIONS) {
    let hits = 0;
    for (const alias of loc.aliases) {
      hits += countPatternMatches(fullText, alias);
    }
    if (hits > 0) {
      upsertEntity(entityMap, { name: loc.name, type: "LOCATION", count: hits });
      knownLocationNames.add(loc.name.toLowerCase());
    }
  }

  // 2. ORG via gazetteer + suffix patterns
  for (const org of ORG_GAZETTEER) {
    const hits = countPatternMatches(fullText, org);
    if (hits > 0) {
      upsertEntity(entityMap, { name: org, type: "ORG", count: hits });
      knownOrgNames.add(org.toLowerCase());
    }
  }

  const orgSuffixRx =
    /\b([A-Z][A-Za-z0-9&'-]+(?:\s+[A-Z][A-Za-z0-9&'-]+){0,3}\s+(?:University|Institute|Observatory|Bank|Authority|Ministry|Commission|Council|Corporation|Foundation|Laboratories|Labs|Technologies|Motors|Airlines|Railways|Hospital))\b/g;
  for (const match of fullText.matchAll(orgSuffixRx)) {
    const candidate = match[1].trim();
    const firstWord = candidate.split(/\s+/)[0];
    if (!NON_PERSON_WORDS.has(firstWord)) {
      upsertEntity(entityMap, { name: candidate, type: "ORG", count: 1 });
      knownOrgNames.add(candidate.toLowerCase());
    }
  }

  // 3. EVENT via gazetteer + event suffix patterns
  for (const evt of EVENT_GAZETTEER) {
    const hits = countPatternMatches(fullText, evt);
    if (hits > 0) {
      upsertEntity(entityMap, { name: evt, type: "EVENT", count: hits });
    }
  }

  const eventSuffixRx =
    /\b([A-Z][A-Za-z0-9'-]+(?:\s+[A-Z][A-Za-z0-9'-]+){0,3}\s+(?:Summit|Conference|Championship|Tournament|Cup|Festival|Budget|Expo|Forum|Symposium|Series|Games|Elections?))\b/g;
  for (const match of fullText.matchAll(eventSuffixRx)) {
    const candidate = match[1].trim();
    const firstWord = candidate.split(/\s+/)[0];
    if (!NON_PERSON_WORDS.has(firstWord)) {
      upsertEntity(entityMap, { name: candidate, type: "EVENT", count: 1 });
    }
  }

  // 4. PERSON via honorific/role patterns + quoted-speaker heuristics + explicit author
  const titledPersonRx =
    /\b(?:Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.|PM|CM|Chief Minister|Prime Minister|Minister|President|CEO|Chairman|Governor|Justice|Coach|Captain)\s+([A-Z][a-z]+(?:\s+[A-Z][a-zA-Z.'-]+){0,2})/g;
  for (const match of fullText.matchAll(titledPersonRx)) {
    const rawName = match[1].trim().replace(/[.,;:]+$/, "");
    const parts = rawName.split(/\s+/);
    if (
      parts.length >= 1 &&
      parts.every(p => !NON_PERSON_WORDS.has(p)) &&
      !knownLocationNames.has(rawName.toLowerCase()) &&
      !knownOrgNames.has(rawName.toLowerCase())
    ) {
      upsertEntity(entityMap, { name: rawName, type: "PERSON", count: 1 });
    }
  }

  const speakerRx =
    /\b([A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?)\s+(?:said|announced|warned|stated|confirmed|praised|explained|noted|urged|launched|led)\b/g;
  for (const match of fullText.matchAll(speakerRx)) {
    const rawName = match[1].trim();
    const parts = rawName.split(/\s+/);
    if (
      parts.every(p => !NON_PERSON_WORDS.has(p)) &&
      !knownLocationNames.has(rawName.toLowerCase()) &&
      !knownOrgNames.has(rawName.toLowerCase())
    ) {
      upsertEntity(entityMap, { name: rawName, type: "PERSON", count: 1 });
    }
  }

  // Also extract real author names (e.g. "Dr. Kavita Iyer", "Priya Nair") while ignoring generic desks
  const authorRaw = String(article.author || "").trim();
  if (authorRaw && !/\b(staff|reporter|desk|bureau|news|team|editorial|unknown)\b/i.test(authorRaw)) {
    const cleanedAuthor = authorRaw.replace(/^(?:Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s+/i, "").trim();
    if (/^[A-Z][a-z]+(?:\s+[A-Z][a-zA-Z.'-]+){1,2}$/.test(cleanedAuthor)) {
      upsertEntity(entityMap, { name: cleanedAuthor, type: "PERSON", count: 1 });
    }
  }

  return [...entityMap.values()]
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
    .slice(0, 16);
}

function tokenizeForTfIdf(text = "") {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .map(t => t.replace(/^-+|-+$/g, ""))
    .filter(t => t.length >= 3 && !/^\d+$/.test(t) && !TFIDF_STOP_WORDS.has(t));
}

/**
 * Compute TF-IDF weighted keywords for an article against a document corpus.
 */
export function extractTfIdfKeywords(article = {}, corpus = [], topN = 6) {
  const titleTokens = tokenizeForTfIdf(article.title || "");
  const descTokens = tokenizeForTfIdf(article.description || "");
  const bodyTokens = tokenizeForTfIdf(article.content || "");

  const weightedCounts = new Map();
  let totalWeight = 0;

  for (const t of titleTokens) {
    weightedCounts.set(t, (weightedCounts.get(t) || 0) + 2.5);
    totalWeight += 2.5;
  }
  for (const t of descTokens) {
    weightedCounts.set(t, (weightedCounts.get(t) || 0) + 1.5);
    totalWeight += 1.5;
  }
  for (const t of bodyTokens) {
    weightedCounts.set(t, (weightedCounts.get(t) || 0) + 1.0);
    totalWeight += 1.0;
  }

  if (totalWeight === 0) return [];

  const docs = Array.isArray(corpus) && corpus.length > 0 ? corpus : [article];
  const docCount = docs.length;
  const docFreq = new Map();

  for (const doc of docs) {
    const docTerms = new Set(
      tokenizeForTfIdf(`${doc.title || ""} ${doc.description || ""} ${doc.content || ""}`)
    );
    for (const term of docTerms) {
      if (weightedCounts.has(term)) {
        docFreq.set(term, (docFreq.get(term) || 0) + 1);
      }
    }
  }

  const scored = [];
  for (const [term, wCount] of weightedCounts.entries()) {
    const tf = wCount / totalWeight;
    const df = docFreq.get(term) || 1;
    const idf = Math.log((docCount + 1) / (df + 1)) + 1;
    scored.push({
      term,
      score: Number((tf * idf).toFixed(4))
    });
  }

  scored.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term));
  return scored.slice(0, topN);
}

/**
 * Auto-assign domain subtopics and blend with top TF-IDF terms to produce canonical topics[].
 */
export function extractTopicsAndSubtopics(article = {}, corpus = [], { maxTopics = 6 } = {}) {
  const combined = `${article.title || ""} ${article.description || ""} ${article.content || ""} ${(article.keywords || []).join(" ")}`.toLowerCase();
  const tfidf = extractTfIdfKeywords(article, corpus, 6);

  const subtopicScores = [];
  for (const rule of SUBTOPIC_TAXONOMY) {
    let hits = 0;
    for (const term of rule.terms) {
      if (combined.includes(term)) {
        hits += term.includes(" ") ? 2 : 1;
      }
    }
    if (hits > 0) {
      subtopicScores.push({ topic: rule.topic, hits });
    }
  }

  subtopicScores.sort((a, b) => b.hits - a.hits || a.topic.localeCompare(b.topic));

  const topics = [];
  const seen = new Set();
  const pushTopic = raw => {
    const clean = String(raw || "").trim();
    if (!clean) return;
    const norm = clean.toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    topics.push(clean);
  };

  for (const st of subtopicScores.slice(0, 3)) {
    pushTopic(st.topic);
  }

  for (const item of tfidf) {
    if (topics.length >= maxTopics) break;
    const label = item.term
      .split("-")
      .map(part => part.charAt(0).toUpperCase() + part.slice(1))
      .join("-");
    pushTopic(label);
  }

  if (topics.length === 0 && article.category) {
    pushTopic(article.category);
  }

  return {
    topics: topics.slice(0, maxTopics),
    subtopics: subtopicScores.slice(0, 3).map(s => s.topic),
    tfidfKeywords: tfidf
  };
}

function parseLlmEntityJson(text = "") {
  const trimmed = String(text || "").trim();
  const match = trimmed.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    const entities = Array.isArray(parsed.entities)
      ? parsed.entities
          .filter(
            e =>
              e &&
              typeof e.name === "string" &&
              VALID_ENTITY_TYPES.has(String(e.type || "").toUpperCase())
          )
          .map(e => ({
            name: e.name.trim().slice(0, 120),
            type: String(e.type).toUpperCase(),
            normalized: e.name.trim().toLowerCase().slice(0, 120),
            count: 1
          }))
      : [];
    const topics = Array.isArray(parsed.topics)
      ? parsed.topics
          .filter(t => typeof t === "string" && t.trim().length >= 2)
          .map(t => t.trim().slice(0, 60))
      : [];
    return { entities, topics };
  } catch {
    return null;
  }
}

/**
 * Full entity, topic, and geo intelligence pipeline:
 * - Always runs deterministic rule/gazetteer NER + India geo resolver + TF-IDF topic modeling
 * - Optionally enriches entities/topics via Day 2 LLM provider when LLM_PROVIDER !== 'none'
 */
export async function extractArticleIntelligence(
  article = {},
  { corpus = [], useLlm = true, userId = "system", llmOverrides = {} } = {}
) {
  const ruleEntities = extractEntitiesRuleBased(article);
  const geo = resolveGeoFromArticle(article);
  const topicData = extractTopicsAndSubtopics(article, corpus);

  const entityMap = new Map();
  for (const ent of ruleEntities) {
    upsertEntity(entityMap, ent);
  }

  const topics = [...topicData.topics];
  const seenTopics = new Set(topics.map(t => t.toLowerCase()));

  let llmEnhanced = false;
  const llmEnabled =
    useLlm &&
    process.env.ENABLE_LLM_ENTITIES !== "false" &&
    llmClient.getConfig(llmOverrides).provider !== "none";

  if (llmEnabled) {
    try {
      const wrapped = wrapUntrustedArticle(article);
      const systemPrompt = [
        "Extract named entities (PERSON, ORG, LOCATION, EVENT) and 2-4 concise news topics.",
        'Respond ONLY with strict JSON: {"entities":[{"name":"...","type":"PERSON|ORG|LOCATION|EVENT"}],"topics":["..."]}.',
        INJECTION_DEFENSE_SYSTEM_RULE
      ].join(" ");

      const llmRes = await llmClient.generate({
        systemPrompt,
        userPrompt: `Extract entities and topics from:\n${wrapped.block}`,
        taskType: "entities:extract",
        userId,
        temperature: 0.1,
        maxTokens: 300,
        ...llmOverrides
      });

      if (!llmRes.fallback && llmRes.text) {
        const parsed = parseLlmEntityJson(llmRes.text);
        if (parsed) {
          for (const ent of parsed.entities) {
            upsertEntity(entityMap, ent);
          }
          for (const t of parsed.topics) {
            const norm = t.toLowerCase();
            if (!seenTopics.has(norm) && topics.length < 8) {
              seenTopics.add(norm);
              topics.push(t);
            }
          }
          llmEnhanced = true;
        }
      }
    } catch {
      // Graceful fallback to rule/gazetteer extraction on any LLM error or quota limit
    }
  }

  return {
    entities: [...entityMap.values()].slice(0, 18),
    topics: topics.slice(0, 8),
    tfidfKeywords: topicData.tfidfKeywords,
    geo,
    llmEnhanced
  };
}

const SENTIMENT_NUMERIC = {
  Positive: 1,
  Analytical: 0.35,
  Neutral: 0,
  Negative: -1
};

/**
 * Build an Entity Page profile: summary stats, matching articles, daily sentiment trend,
 * and top co-occurring entities.
 */
export async function getEntityProfile(rawName, { limit = 20 } = {}) {
  const cleanName = String(rawName || "").trim();
  if (cleanName.length < 2) return null;

  const normalized = cleanName.toLowerCase();
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20));
  const safeRx = new RegExp(`^${escapeRegExp(cleanName)}$`, "i");

  const articles = await News.find({
    moderationStatus: { $ne: "removed" },
    $or: [
      { "entities.normalized": normalized },
      { "entities.name": safeRx },
      { "geo.city": safeRx },
      { "geo.state": safeRx },
      { "geo.country": safeRx }
    ]
  })
    .select("-embedding")
    .sort({ publishedAt: -1 })
    .limit(100)
    .lean();

  if (articles.length === 0) return null;

  let displayName = cleanName;
  const typeCounts = new Map();
  let totalMentions = 0;
  const sources = new Set();
  const categoryCounts = new Map();
  const topicCounts = new Map();
  const sentimentBreakdown = { Positive: 0, Negative: 0, Neutral: 0, Analytical: 0 };
  const dailyMap = new Map();
  const coOccurMap = new Map();
  let geoMeta = null;

  for (const art of articles) {
    sources.add(art.source || "Unknown");
    categoryCounts.set(art.category || "General", (categoryCounts.get(art.category || "General") || 0) + 1);

    for (const t of art.topics || art.keywords || []) {
      topicCounts.set(t, (topicCounts.get(t) || 0) + 1);
    }

    const sent = art.sentiment || "Neutral";
    sentimentBreakdown[sent] = (sentimentBreakdown[sent] || 0) + 1;

    const dateKey = new Date(art.publishedAt || art.createdAt || Date.now()).toISOString().slice(0, 10);
    if (!dailyMap.has(dateKey)) {
      dailyMap.set(dateKey, {
        date: dateKey,
        positive: 0,
        negative: 0,
        neutral: 0,
        analytical: 0,
        scoreSum: 0,
        count: 0
      });
    }
    const bucket = dailyMap.get(dateKey);
    bucket.count++;
    bucket.scoreSum += SENTIMENT_NUMERIC[sent] ?? 0;
    if (sent === "Positive") bucket.positive++;
    else if (sent === "Negative") bucket.negative++;
    else if (sent === "Analytical") bucket.analytical++;
    else bucket.neutral++;

    let matchedInEntities = false;
    for (const ent of art.entities || []) {
      const entNorm = (ent.normalized || ent.name || "").toLowerCase();
      if (entNorm === normalized) {
        matchedInEntities = true;
        displayName = ent.name;
        typeCounts.set(ent.type, (typeCounts.get(ent.type) || 0) + (ent.count || 1));
        totalMentions += ent.count || 1;
      } else if (entNorm) {
        const coKey = `${ent.type}:${entNorm}`;
        const existing = coOccurMap.get(coKey);
        if (existing) {
          existing.coOccurrences++;
        } else {
          coOccurMap.set(coKey, {
            name: ent.name,
            normalized: entNorm,
            type: ent.type,
            coOccurrences: 1
          });
        }
      }
    }

    if (!matchedInEntities) {
      totalMentions++;
      typeCounts.set("LOCATION", (typeCounts.get("LOCATION") || 0) + 1);
    }

    if (
      !geoMeta &&
      art.geo &&
      ((art.geo.city && art.geo.city.toLowerCase() === normalized) ||
        (art.geo.state && art.geo.state.toLowerCase() === normalized) ||
        (art.geo.country && art.geo.country.toLowerCase() === normalized))
    ) {
      geoMeta = art.geo;
    }
  }

  const primaryType =
    [...typeCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "LOCATION";

  const sentimentTrend = [...dailyMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ scoreSum, ...rest }) => ({
      ...rest,
      avgScore: rest.count ? Number((scoreSum / rest.count).toFixed(2)) : 0
    }));

  const coOccurringEntities = [...coOccurMap.values()]
    .sort((a, b) => b.coOccurrences - a.coOccurrences || a.name.localeCompare(b.name))
    .slice(0, 12);

  const topTopics = [...topicCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([topic, count]) => ({ topic, count }));

  const categories = [...categoryCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category, count]) => ({ category, count }));

  const publishedTimes = articles
    .map(a => new Date(a.publishedAt || a.createdAt || Date.now()).getTime())
    .sort((a, b) => a - b);

  return {
    profile: {
      name: displayName,
      normalized,
      type: primaryType,
      totalMentions,
      articleCount: articles.length,
      sourcesCount: sources.size,
      categories,
      topTopics,
      geo: geoMeta,
      sentimentBreakdown,
      firstSeenAt: new Date(publishedTimes[0]).toISOString(),
      lastSeenAt: new Date(publishedTimes[publishedTimes.length - 1]).toISOString()
    },
    sentimentTrend,
    coOccurringEntities,
    articles: articles.slice(0, safeLimit)
  };
}
