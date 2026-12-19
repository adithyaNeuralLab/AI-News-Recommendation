import { showToast } from "./toast.js";
import { t } from "./i18n.js";

const ttsBar = document.getElementById("ttsBar");
const ttsTrackTitle = document.getElementById("ttsTrackTitle");
const ttsSpeedSelect = document.getElementById("ttsSpeedSelect");
const ttsPauseBtn = document.getElementById("ttsPauseBtn");
const ttsNextBtn = document.getElementById("ttsNextBtn");
const ttsStopBtn = document.getElementById("ttsStopBtn");

const LANG_LOCALE_MAP = {
  en: "en-US",
  kn: "kn-IN",
  hi: "hi-IN",
  ta: "ta-IN",
  te: "te-IN",
  mr: "mr-IN",
  bn: "bn-IN"
};

let lastText = "";
let lastTitle = "";
let lastLang = "en";
let speechQueue = [];
let queueIndex = -1;
let sessionToken = 0;

function updateNextButtonVisibility() {
  if (!ttsNextBtn) return;
  const hasNext = queueIndex >= 0 && queueIndex < speechQueue.length - 1;
  ttsNextBtn.hidden = !hasNext;
}

function playSingleUtterance({ title, text, langCode, labelPrefix = "", onComplete }) {
  const token = ++sessionToken;
  window.speechSynthesis.cancel();
  lastTitle = title;
  lastText = text;
  lastLang = langCode;

  const utterance = new SpeechSynthesisUtterance(`${title}. ${text}`);
  const targetLocale = LANG_LOCALE_MAP[langCode] || "en-US";
  utterance.lang = targetLocale;
  utterance.rate = Number(ttsSpeedSelect?.value || 1) || 1;

  const voices = window.speechSynthesis.getVoices();
  const matchedVoice = voices.find(v => v.lang.toLowerCase().startsWith(langCode.toLowerCase()));
  if (matchedVoice) utterance.voice = matchedVoice;

  if (ttsBar && ttsTrackTitle) {
    ttsTrackTitle.textContent = `${labelPrefix}${title} (${utterance.rate}x)`;
    ttsBar.hidden = false;
  }
  if (ttsPauseBtn) ttsPauseBtn.textContent = t("btn.pause");
  updateNextButtonVisibility();

  utterance.onend = () => {
    if (token !== sessionToken) return;
    if (onComplete) {
      onComplete();
    } else if (ttsBar) {
      ttsBar.hidden = true;
    }
  };

  utterance.onerror = () => {
    if (token !== sessionToken) return;
    if (onComplete) {
      onComplete();
    } else if (ttsBar) {
      ttsBar.hidden = true;
    }
  };

  window.speechSynthesis.speak(utterance);
}

function playCurrentQueueItem() {
  if (queueIndex < 0 || queueIndex >= speechQueue.length) {
    stopSpeaking();
    return;
  }
  const item = speechQueue[queueIndex];
  const total = speechQueue.length;
  const stepNum = queueIndex + 1;
  playSingleUtterance({
    title: `Story ${stepNum} of ${total}: ${item.title}`,
    text: item.text || "",
    langCode: item.lang || "en",
    labelPrefix: `[${stepNum}/${total}] `,
    onComplete: () => {
      if (queueIndex + 1 < speechQueue.length) {
        queueIndex += 1;
        playCurrentQueueItem();
      } else {
        stopSpeaking();
      }
    }
  });
}

export function initTtsPlayer() {
  if (!ttsPauseBtn || !ttsStopBtn || !ttsSpeedSelect) return;

  ttsPauseBtn.addEventListener("click", () => {
    if (!("speechSynthesis" in window)) return;
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      ttsPauseBtn.textContent = t("btn.pause");
    } else if (window.speechSynthesis.speaking) {
      window.speechSynthesis.pause();
      ttsPauseBtn.textContent = t("btn.resume");
    }
  });

  ttsNextBtn?.addEventListener("click", () => {
    if (queueIndex >= 0 && queueIndex + 1 < speechQueue.length) {
      queueIndex += 1;
      playCurrentQueueItem();
    }
  });

  ttsStopBtn.addEventListener("click", stopSpeaking);

  ttsSpeedSelect.addEventListener("change", () => {
    if (!window.speechSynthesis?.speaking) return;
    if (queueIndex >= 0 && queueIndex < speechQueue.length) {
      playCurrentQueueItem();
    } else if (lastText) {
      speakText(lastTitle, lastText, lastLang);
    }
  });
}

export function stopSpeaking() {
  sessionToken += 1;
  speechQueue = [];
  queueIndex = -1;
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (ttsBar) ttsBar.hidden = true;
  if (ttsNextBtn) ttsNextBtn.hidden = true;
  if (ttsPauseBtn) ttsPauseBtn.textContent = t("btn.pause");
  lastText = "";
}

export function speakText(title, text, langCode = "en") {
  if (!("speechSynthesis" in window)) {
    showToast("Text-to-Speech is not supported in this browser", "error");
    return;
  }
  speechQueue = [];
  queueIndex = -1;
  playSingleUtterance({ title, text, langCode });
}

/**
 * Hands-free "Read my digest" mode: queues TTS playback for up to 5 top stories.
 */
export function speakQueue(items = [], defaultLang = "en") {
  if (!("speechSynthesis" in window)) {
    showToast("Text-to-Speech is not supported in this browser", "error");
    return false;
  }
  const normalized = (Array.isArray(items) ? items : [])
    .slice(0, 5)
    .map(item => ({
      title: String(item.title || "").trim(),
      text: String(item.text || item.summaryShort || item.summaries?.short || item.description || "").trim(),
      lang: item.lang || item.language || defaultLang || "en"
    }))
    .filter(item => item.title.length > 0);

  if (normalized.length === 0) {
    showToast("No stories available to queue for audio digest", "info");
    return false;
  }

  speechQueue = normalized;
  queueIndex = 0;
  playCurrentQueueItem();
  return true;
}
