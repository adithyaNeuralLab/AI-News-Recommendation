import { showToast } from "./toast.js";

const ttsBar = document.getElementById("ttsBar");
const ttsTrackTitle = document.getElementById("ttsTrackTitle");
const ttsSpeedSelect = document.getElementById("ttsSpeedSelect");
const ttsPauseBtn = document.getElementById("ttsPauseBtn");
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

export function initTtsPlayer() {
  if (!ttsPauseBtn || !ttsStopBtn || !ttsSpeedSelect) return;

  ttsPauseBtn.addEventListener("click", () => {
    if (!("speechSynthesis" in window)) return;
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      ttsPauseBtn.textContent = "Pause";
    } else if (window.speechSynthesis.speaking) {
      window.speechSynthesis.pause();
      ttsPauseBtn.textContent = "Resume";
    }
  });

  ttsStopBtn.addEventListener("click", stopSpeaking);

  ttsSpeedSelect.addEventListener("change", () => {
    if (lastText && window.speechSynthesis?.speaking) {
      speakText(lastTitle, lastText, lastLang);
    }
  });
}

export function stopSpeaking() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (ttsBar) ttsBar.hidden = true;
  if (ttsPauseBtn) ttsPauseBtn.textContent = "Pause";
  lastText = "";
}

export function speakText(title, text, langCode = "en") {
  if (!("speechSynthesis" in window)) {
    showToast("Text-to-Speech is not supported in this browser", "error");
    return;
  }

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
    ttsTrackTitle.textContent = `${title} (${utterance.rate}x)`;
    ttsBar.hidden = false;
  }

  utterance.onend = () => {
    if (ttsBar) ttsBar.hidden = true;
  };
  utterance.onerror = () => {
    if (ttsBar) ttsBar.hidden = true;
  };

  window.speechSynthesis.speak(utterance);
}
