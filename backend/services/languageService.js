export const VALID_LANGUAGE_CODES = ["en", "kn", "hi", "ta", "te", "mr", "bn"];

const SCRIPT_RANGES = [
  { code: "kn", rx: /[\u0C80-\u0CFF]/g },
  { code: "ta", rx: /[\u0B80-\u0BFF]/g },
  { code: "te", rx: /[\u0C00-\u0C7F]/g },
  { code: "bn", rx: /[\u0980-\u09FF]/g },
  { code: "devanagari", rx: /[\u0900-\u097F]/g }
];

const MARATHI_MARKERS = [
  "आहे", "आहेत", "नाही", "नाहीत", "आणि", "साठी", "मध्ये", "केले", "झाले",
  "महाराष्ट्र", "पुणे", "मुंबई", "बातम्या", "माहिती", "यांनी", "येथे",
  "करण्यात", "असून", "होणार", "यांचे", "मराठी"
];

const HINDI_MARKERS = [
  "है", "हैं", "नहीं", "और", "लिए", "में", "किया", "हुआ", "हुई",
  "भारत", "समाचार", "दिल्ली", "सरकार", "रहा", "रही", "गया", "गई",
  "द्वारा", "होगा", "हिन्दी", "हिंदी"
];

// Character trigram profiles for lightweight n-gram fallback on Latin/romanized text
const NGRAM_PROFILES = {
  en: ["the", "ing", "and", "ion", "tio", "ent", "for", "ati", "ter", "tha", "ere", "his", "her", "hat", "est", "pro", "com"],
  kn: ["alu", "adu", "ann", "gal", "uru", "nda", "lli", "kke", "ige", "ada", "ina", "kar", "nat", "eng", "sud"],
  hi: ["hai", "aur", "nah", "kar", "bha", "sam", "ach", "des", "sar", "par", "mein", "kiy", "hua", "rah"]
};

/**
 * Phonetic Latin -> Regional script transliteration dictionary (with emphasis on Kannada & Indian news terms).
 */
const PHONETIC_TO_INDIC = {
  bengaluru: ["ಬೆಂಗಳೂರು", "बेंगलुरु", "பெங்களூரு", "బెంగళూరు", "বেঙ্গালুরু"],
  bangalore: ["ಬೆಂಗಳೂರು", "बेंगलुरु"],
  mysuru: ["ಮೈಸೂರು", "मैसूरु", "मैसूर"],
  mysore: ["ಮೈಸೂರು", "मैसूर"],
  mangaluru: ["ಮಂಗಳೂರು", "मंगलुरु", "मंगलौर"],
  mangalore: ["ಮಂಗಳೂರು", "मंगलौर"],
  hubballi: ["ಹುಬ್ಬಳ್ಳಿ", "हुबली", "हुब्बल्ली"],
  hubli: ["ಹುಬ್ಬಳ್ಳಿ", "हुबली"],
  karnataka: ["ಕರ್ನಾಟಕ", "कर्नाटक", "கர்நாடகா", "కర్ణాటక", "কর্ণাটক"],
  india: ["ಭಾರತ", "भारत", "இந்தியா", "భారతదేశం", "ভারত"],
  bharata: ["ಭಾರತ", "भारत"],
  bharat: ["ಭಾರತ", "भारत"],
  metro: ["ಮೆಟ್ರೋ", "मेट्रो", "மெட்ரோ", "మెట్రో", "মেট্রো"],
  namma: ["ನಮ್ಮ"],
  cricket: ["ಕ್ರಿಕೆಟ್", "क्रिकेट", "கிரிக்கெட்", "క్రికెట్", "ক্রিকেট"],
  suddhi: ["ಸುದ್ದಿ"],
  suddi: ["ಸುದ್ದಿ"],
  news: ["ಸುದ್ದಿ", "समाचार", "செய்தி", "వార్తలు", "बातम्या", "সংবাদ"],
  tech: ["ತಂತ್ರಜ್ಞಾನ", "प्रौद्योगिकी", "तंत्रज्ञान", "প্রযুক্তি"],
  technology: ["ತಂತ್ರಜ್ಞಾನ", "प्रौद्योगिकी", "தொழில்நுட்பம்", "సాంకేతికత", "तंत्रज्ञान", "প্রযুক্তি"],
  ai: ["ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ", "एआई", "कृत्रिम बुद्धिमत्ता"],
  traffic: ["ಸಂಚಾರ", "ट्रैफिक", "यातायात"],
  transit: ["ಸಾರಿಗೆ", "परिवहन"],
  solar: ["ಸೌರ", "सौर", "சூரிய", "సౌర", "সৌর"],
  energy: ["ಇಂಧನ", "ऊर्जा", "आर्जा", "சக்தி", "శక్తి", "শক্তি"],
  petrol: ["ಪೆಟ್ರೋಲ್", "पेट्रोल", "பெட்ரோல்", "పెట్రోల్", "পেট্রোল"],
  fuel: ["ಇಂಧನ", "ईंधन"],
  health: ["ಆರೋಗ್ಯ", "स्वास्थ्य", "சுகாதாரம்", "ఆరోగ్యం", "आरोग्य", "স্বাস্থ্য"],
  arogya: ["ಆರೋಗ್ಯ", "आरोग्य"],
  education: ["ಶಿಕ್ಷಣ", "शिक्षा", "கல்வி", "విద్య", "शिक्षण", "শিক্ষা"],
  shikshana: ["ಶಿಕ್ಷಣ"],
  science: ["ವಿಜ್ಞಾನ", "विज्ञान", "அறிவியல்", "విజ్ఞానం", "বিজ্ঞান"],
  vijnana: ["ವಿಜ್ಞಾನ"],
  sports: ["ಕ್ರೀಡೆ", "खेल", "விளையாட்டு", "క్రీడలు", "क्रीडा", "খেলাধুলা"],
  business: ["ವ್ಯಾಪಾರ", "व्यापार", "வணிகம்", "వ్యాపారం", "व्यवसाय", "ব্যবসা"],
  chennai: ["ಚೆನ್ನೈ", "चेन्नई", "சென்னை", "చెన్నై", "চেন্নাই"],
  hyderabad: ["ಹೈದರಾಬಾದ್", "हैदराबाद", "ஐதராபாத்", "హైదరాబాద్", "হায়দ্রাবাদ"],
  mumbai: ["ಮುಂಬೈ", "मुंबई", "மும்பை", "ముంబై", "মুম্বাই"],
  delhi: ["ದೆಹಲಿ", "दिल्ली", "டெல்லி", "ఢిల్లీ", "দিল্লি"],
  kolkata: ["ಕೋಲ್ಕತ್ತಾ", "कोलकाता", "கொல்கத்தா", "కోల్‌కతా", "কলকাতা"],
  pune: ["ಪುಣೆ", "पुणे"],
  kannada: ["ಕನ್ನಡ", "कन्नड़"],
  hindi: ["ಹಿಂದಿ", "हिन्दी", "हिंदी"],
  tamil: ["ತಮಿಳು", "तमिल", "தமிழ்"],
  telugu: ["ತೆಲುಗು", "तेलुगु", "తెలుగు"],
  marathi: ["ಮರಾಠಿ", "मराठी"],
  bengali: ["ಬಂಗಾಳಿ", "बंगाली", "বাংলা"],
  isro: ["ಇಸ್ರೋ", "इसरो", "இஸ்ரோ", "ఇస్రో", "ইসরো"],
  iisc: ["ಐಐಎಸ್ಸಿ", "आईआईएससी"],
  dasara: ["ದಸರಾ", "दशहरा"]
};

// Reverse Indic -> English/Latin semantic bridge for cross-lingual embeddings & search
const INDIC_TO_LATIN_PAIRS = (() => {
  const pairs = [];
  for (const [latin, scripts] of Object.entries(PHONETIC_TO_INDIC)) {
    for (const s of scripts) {
      pairs.push([s, latin]);
    }
  }
  // Extra native news vocabulary for cross-lingual alignment
  const extra = [
    ["ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ", "artificial intelligence ai"],
    ["ಯಂತ್ರ ಕಲಿಕೆ", "machine learning ai"],
    ["ಬಾಹ್ಯಾಕಾಶ", "space astronomy"],
    ["ಮಾರುಕಟ್ಟೆ", "market business"],
    ["ಸ್ಟಾರ್ಟಪ್", "startup business"],
    ["ಸಂಶೋಧನೆ", "research science"],
    ["ಭದ್ರತೆ", "security cybersecurity"],
    ["ಸಂಚಾರ ವ್ಯವಸ್ಥೆ", "traffic transit corridor"],
    ["ನಮ್ಮ ಮೆಟ್ರೋ", "namma metro transit"],
    ["ವಿದ್ಯುತ್", "electric grid energy"],
    ["ಬ್ಯಾಟರಿ", "battery storage"],
    ["ಬೆಲೆ ಏರಿಕೆ", "price hike rising costs"],
    ["प्रौद्योगिकी", "technology"],
    ["अंतरिक्ष", "space"],
    ["नवीकरणीय", "renewable clean energy"],
    ["बैटरी", "battery storage"],
    ["विद्युत", "electric grid"],
    ["परिवहन", "transit transport"],
    ["मशीन लर्निंग", "machine learning ai"]
  ];
  for (const [indic, en] of extra) {
    pairs.push([indic, en]);
  }
  // Longer phrases first
  pairs.sort((a, b) => b[0].length - a[0].length);
  return pairs;
})();

// Lightweight rule-based phonetic Latin -> Kannada syllable fallback for unlisted proper nouns
const KN_CONSONANTS = [
  ["ksh", "ಕ್ಷ"], ["ngh", "ಂಘ"], ["ng", "ಂಗ"], ["chh", "ಛ"], ["ch", "ಚ"],
  ["sh", "ಶ"], ["th", "ತ"], ["dh", "ಧ"], ["bh", "ಭ"], ["ph", "ಫ"], ["kh", "ಖ"],
  ["gh", "ಘ"], ["jh", "ಝ"], ["ny", "ಞ"],
  ["k", "ಕ"], ["g", "ಗ"], ["j", "ಜ"], ["t", "ಟ"], ["d", "ಡ"], ["n", "ನ"],
  ["p", "ಪ"], ["b", "ಬ"], ["m", "ಮ"], ["y", "ಯ"], ["r", "ರ"], ["l", "ಲ"],
  ["v", "ವ"], ["w", "ವ"], ["s", "ಸ"], ["h", "ಹ"]
];

const KN_VOWEL_MATRAS = [
  ["aa", "ಾ"], ["ee", "ೀ"], ["oo", "ೂ"], ["ai", "ೈ"], ["au", "ೌ"],
  ["a", ""], ["i", "ಿ"], ["u", "ು"], ["e", "ೆ"], ["o", "ೊ"]
];

const KN_INDEPENDENT_VOWELS = [
  ["aa", "ಆ"], ["ee", "ಈ"], ["oo", "ಊ"], ["ai", "ಐ"], ["au", "ಔ"],
  ["a", "ಅ"], ["i", "ಇ"], ["u", "ಉ"], ["e", "ಎ"], ["o", "ಒ"]
];

/**
 * Rule-based phonetic Latin -> Kannada script converter for arbitrary words.
 */
export function phoneticLatinToKannada(word = "") {
  const clean = String(word || "").trim().toLowerCase();
  if (!clean || !/^[a-z]+$/.test(clean)) return "";

  if (PHONETIC_TO_INDIC[clean]?.[0] && /[\u0C80-\u0CFF]/.test(PHONETIC_TO_INDIC[clean][0])) {
    return PHONETIC_TO_INDIC[clean][0];
  }

  let out = "";
  let i = 0;
  while (i < clean.length) {
    const rest = clean.slice(i);

    let matchedConsonant = null;
    for (const [lat, kn] of KN_CONSONANTS) {
      if (rest.startsWith(lat)) {
        matchedConsonant = [lat, kn];
        break;
      }
    }

    if (matchedConsonant) {
      i += matchedConsonant[0].length;
      const afterC = clean.slice(i);
      let matchedVowel = null;
      for (const [vLat, vMatra] of KN_VOWEL_MATRAS) {
        if (afterC.startsWith(vLat)) {
          matchedVowel = [vLat, vMatra];
          break;
        }
      }
      if (matchedVowel) {
        out += matchedConsonant[1] + matchedVowel[1];
        i += matchedVowel[0].length;
      } else {
        out += matchedConsonant[1] + (i < clean.length ? "್" : "");
      }
      continue;
    }

    let matchedIndVowel = null;
    for (const [vLat, knV] of KN_INDEPENDENT_VOWELS) {
      if (rest.startsWith(vLat)) {
        matchedIndVowel = [vLat, knV];
        break;
      }
    }
    if (matchedIndVowel) {
      out += matchedIndVowel[1];
      i += matchedIndVowel[0].length;
      continue;
    }

    i++;
  }

  return out;
}

/**
 * Expand a phonetic Latin query (e.g., "bengaluru metro") with matching native regional
 * script equivalents (e.g., "ಬೆಂಗಳೂರು", "बेंगलुरु", "ಮೆಟ್ರೋ") for multilingual search.
 */
export function transliterateToRegionalTerms(query = "") {
  const tokens = String(query || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u0DFF\s-]/g, " ")
    .split(/\s+/)
    .filter(t => t.length >= 2)
    .slice(0, 8);

  const expanded = new Set(tokens);
  const regionalAdditions = [];

  for (const token of tokens) {
    if (PHONETIC_TO_INDIC[token]) {
      for (const nativeTerm of PHONETIC_TO_INDIC[token]) {
        if (!expanded.has(nativeTerm)) {
          expanded.add(nativeTerm);
          regionalAdditions.push(nativeTerm);
        }
      }
    } else if (/^[a-z]{4,}$/.test(token)) {
      const kn = phoneticLatinToKannada(token);
      if (kn && kn.length >= 2 && !expanded.has(kn)) {
        expanded.add(kn);
        regionalAdditions.push(kn);
      }
    }
  }

  return {
    originalTokens: tokens,
    regionalAdditions,
    allTerms: Array.from(expanded)
  };
}

/**
 * Map known Indic script terms in a text to Latin/English equivalents so cross-lingual
 * embeddings and keyword matching align regional stories with English stories.
 */
export function normalizeIndicToLatin(text = "") {
  const raw = String(text || "");
  if (!raw || !/[\u0900-\u0DFF]/.test(raw)) return "";

  const matched = [];
  for (const [indic, latin] of INDIC_TO_LATIN_PAIRS) {
    if (raw.includes(indic)) {
      matched.push(latin);
    }
  }
  return matched.join(" ");
}

/**
 * Detect language of an article or query using Unicode script detection
 * (Kannada, Hindi, Tamil, Telugu, Marathi, Bengali) + Devanagari Hindi/Marathi
 * disambiguation + character n-gram fallback.
 */
export function detectLanguage(text = "") {
  const raw = String(text || "").trim();
  if (!raw) {
    return { language: "en", confidence: 0.5, method: "default" };
  }

  const scriptCounts = {};
  let totalIndic = 0;

  for (const { code, rx } of SCRIPT_RANGES) {
    const matches = raw.match(rx);
    const count = matches ? matches.length : 0;
    scriptCounts[code] = count;
    totalIndic += count;
  }

  const latinMatches = raw.match(/[A-Za-z]/g);
  const latinCount = latinMatches ? latinMatches.length : 0;

  if (totalIndic >= 3 && totalIndic >= latinCount * 0.25) {
    // Pick dominant Indic script
    const dominant = Object.entries(scriptCounts).sort((a, b) => b[1] - a[1])[0];
    const [scriptCode, count] = dominant;
    const confidence = Number(Math.min(0.99, 0.7 + count / Math.max(count + latinCount, 10) * 0.29).toFixed(2));

    if (scriptCode !== "devanagari") {
      return { language: scriptCode, confidence, method: "script" };
    }

    // Disambiguate Devanagari: Marathi vs Hindi
    let mrScore = 0;
    let hiScore = 0;

    // 'ळ' (retroflex lateral) and 'ऱ' are strong Marathi markers rarely used in standard Hindi
    if (raw.includes("ळ")) mrScore += 4;
    if (raw.includes("ऱ")) mrScore += 3;

    for (const marker of MARATHI_MARKERS) {
      if (raw.includes(marker)) mrScore += 2;
    }
    for (const marker of HINDI_MARKERS) {
      if (raw.includes(marker)) hiScore += 2;
    }

    const chosen = mrScore > hiScore ? "mr" : "hi";
    return {
      language: chosen,
      confidence: Number(Math.min(0.98, 0.75 + Math.abs(mrScore - hiScore) * 0.04).toFixed(2)),
      method: "script-devanagari"
    };
  }

  // Character 3-gram fallback for Latin / romanized text
  const lower = raw.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  if (lower.length >= 6) {
    const scores = { en: 0, kn: 0, hi: 0 };
    for (const [lang, ngrams] of Object.entries(NGRAM_PROFILES)) {
      for (const ng of ngrams) {
        if (lower.includes(ng)) scores[lang]++;
      }
    }

    if (scores.kn >= 3 && scores.kn > scores.en + 1) {
      return { language: "kn", confidence: 0.65, method: "ngram" };
    }
    if (scores.hi >= 3 && scores.hi > scores.en + 1) {
      return { language: "hi", confidence: 0.65, method: "ngram" };
    }
  }

  return { language: "en", confidence: latinCount >= 5 ? 0.92 : 0.6, method: "ngram" };
}
