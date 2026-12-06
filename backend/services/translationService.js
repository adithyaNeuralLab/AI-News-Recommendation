export const SUPPORTED_LANGUAGES = [
  { code: "en", name: "English", nativeName: "English" },
  { code: "kn", name: "Kannada", nativeName: "ಕನ್ನಡ" },
  { code: "hi", name: "Hindi", nativeName: "हिन्दी" },
  { code: "ta", name: "Tamil", nativeName: "தமிழ்" },
  { code: "te", name: "Telugu", nativeName: "తెలుగు" },
  { code: "mr", name: "Marathi", nativeName: "मराठी" },
  { code: "bn", name: "Bengali", nativeName: "বাংলা" }
];

const PHRASE_GLOSSARY = {
  kn: {
    headerPrefix: "[ಕನ್ನಡ ಅನುವಾದ]",
    "artificial intelligence": "ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ",
    "machine learning": "ಯಂತ್ರ ಕಲಿಕೆ",
    technology: "ತಂತ್ರಜ್ಞಾನ",
    business: "ವ್ಯಾಪಾರ",
    science: "ವಿಜ್ಞಾನ",
    sports: "ಕ್ರೀಡೆ",
    cricket: "ಕ್ರಿಕೆಟ್",
    health: "ಆರೋಗ್ಯ",
    education: "ಶಿಕ್ಷಣ",
    space: "ಬಾಹ್ಯಾಕಾಶ",
    market: "ಮಾರುಕಟ್ಟೆ",
    startup: "ಸ್ಟಾರ್ಟಪ್",
    cloud: "ಕ್ಲೌಡ್",
    research: "ಸಂಶೋಧನೆ",
    security: "ಭದ್ರತೆ",
    breakthrough: "ಮಹತ್ವದ ಸಾಧನೆ",
    india: "ಭಾರತ",
    news: "ಸುದ್ದಿ",
    summary: "ಸಾರಾಂಶ"
  },
  hi: {
    headerPrefix: "[हिन्दी अनुवाद]",
    "artificial intelligence": "कृत्रिम बुद्धिमत्ता",
    "machine learning": "मशीन लर्निंग",
    technology: "प्रौद्योगिकी",
    business: "व्यापार",
    science: "विज्ञान",
    sports: "खेल",
    cricket: "क्रिकेट",
    health: "स्वास्थ्य",
    education: "शिक्षा",
    space: "अंतरिक्ष",
    market: "बाज़ार",
    startup: "स्टार्टअप",
    cloud: "क्लाउड",
    research: "अनुसंधान",
    security: "सुरक्षा",
    breakthrough: "बड़ी सफलता",
    india: "भारत",
    news: "समाचार",
    summary: "सारांश"
  },
  ta: {
    headerPrefix: "[தமிழ் மொழிபெயர்ப்பு]",
    "artificial intelligence": "செயற்கை நுண்ணறிவு",
    "machine learning": "இயந்திர கற்றல்",
    technology: "தொழில்நுட்பம்",
    business: "வணிகம்",
    science: "அறிவியல்",
    sports: "விளையாட்டு",
    cricket: "கிரிக்கெட்",
    health: "சுகாதாரம்",
    education: "கல்வி",
    space: "விண்வெளி",
    india: "இந்தியா",
    news: "செய்தி",
    summary: "சுருக்கம்"
  },
  te: {
    headerPrefix: "[తెలుగు అనువాదం]",
    "artificial intelligence": "కృత్రిమ మేధస్సు",
    "machine learning": "మెషిన్ లెర్నింగ్",
    technology: "సాంకేతికత",
    business: "వ్యాపారం",
    science: "విజ్ఞానం",
    sports: "క్రీడలు",
    cricket: "క్రికెట్",
    health: "ఆరోగ్యం",
    education: "విద్య",
    space: "అంతరిక్షం",
    india: "భారతదేశం",
    news: "వార్తలు",
    summary: "సారాంశం"
  },
  mr: {
    headerPrefix: "[मराठी भाषांतर]",
    "artificial intelligence": "कृत्रिम बुद्धिमत्ता",
    technology: "तंत्रज्ञान",
    business: "व्यवसाय",
    science: "विज्ञान",
    sports: "क्रीडा",
    health: "आरोग्य",
    education: "शिक्षण",
    india: "भारत",
    news: "बातम्या",
    summary: "सारांश"
  },
  bn: {
    headerPrefix: "[বাংলা অনুবাদ]",
    "artificial intelligence": "কৃত্রিম বুদ্ধিমত্তা",
    technology: "প্রযুক্তি",
    business: "ব্যবসা",
    science: "বিজ্ঞান",
    sports: "খেলাধুলা",
    health: "স্বাস্থ্য",
    education: "শিক্ষা",
    india: "ভারত",
    news: "সংবাদ",
    summary: "সারসংক্ষেপ"
  }
};

const translationCache = new Map();

function localTranslateText(text, targetLang) {
  if (!text || targetLang === "en") return text;
  const glossary = PHRASE_GLOSSARY[targetLang];
  if (!glossary) return text;

  let output = text;
  const entries = Object.entries(glossary)
    .filter(([k]) => k !== "headerPrefix")
    .sort((a, b) => b[0].length - a[0].length);

  for (const [enTerm, localized] of entries) {
    const regex = new RegExp(`\\b${enTerm}\\b`, "gi");
    output = output.replace(regex, `${localized}`);
  }

  return `${glossary.headerPrefix} ${output}`;
}

/**
 * Translate article headline, summary, and category into a target Indian/regional language.
 */
export async function translateArticlePayload({ title, summary, category }, targetLang = "en") {
  const langMeta = SUPPORTED_LANGUAGES.find(l => l.code === targetLang);
  if (!langMeta || targetLang === "en") {
    return { language: "en", languageName: "English", title, summary, category, engine: "native" };
  }

  const cacheKey = `${targetLang}:${title}:${summary}`;
  if (translationCache.has(cacheKey)) {
    return translationCache.get(cacheKey);
  }

  const libreUrl = (process.env.LIBRETRANSLATE_URL || "").trim();
  if (libreUrl) {
    try {
      const res = await fetch(`${libreUrl.replace(/\/$/, "")}/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: `${title}\n---\n${summary}`, source: "en", target: targetLang }),
        signal: AbortSignal.timeout(5000)
      });
      if (res.ok) {
        const data = await res.json();
        const [tTitle, tSummary] = String(data.translatedText || "").split("\n---\n");
        const result = {
          language: targetLang,
          languageName: langMeta.nativeName,
          title: tTitle || localTranslateText(title, targetLang),
          summary: tSummary || localTranslateText(summary, targetLang),
          category: localTranslateText(category, targetLang),
          engine: "libretranslate"
        };
        translationCache.set(cacheKey, result);
        return result;
      }
    } catch {
      // Fall back to deterministic offline glossary engine
    }
  }

  const result = {
    language: targetLang,
    languageName: langMeta.nativeName,
    title: localTranslateText(title, targetLang),
    summary: localTranslateText(summary, targetLang),
    category: localTranslateText(category, targetLang),
    engine: "local-glossary"
  };

  translationCache.set(cacheKey, result);
  return result;
}
