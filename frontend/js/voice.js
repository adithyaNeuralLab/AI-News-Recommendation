import { showToast } from "./toast.js";
import { t } from "./i18n.js";

export const VOICE_LOCALE_MAP = {
  en: "en-IN",
  kn: "kn-IN",
  hi: "hi-IN",
  ta: "ta-IN",
  te: "te-IN",
  mr: "mr-IN",
  bn: "bn-IN"
};

/**
 * Initialize Web Speech Recognition voice search with selectable regional language.
 */
export function initVoiceSearch({
  buttonId = "voiceSearchBtn",
  langSelectId = "voiceLangSelect",
  inputId = "searchInput",
  onResult
} = {}) {
  const btn = document.getElementById(buttonId);
  const langSelect = document.getElementById(langSelectId);
  const input = document.getElementById(inputId);
  if (!btn || !input) return null;

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let isListening = false;

  const setListeningState = active => {
    isListening = active;
    btn.classList.toggle("is-listening", active);
    btn.setAttribute("aria-pressed", String(active));
    btn.textContent = active ? "Listening..." : t("btn.voiceSearch");
  };

  btn.addEventListener("click", () => {
    if (!SpeechRecognition) {
      showToast("Voice search requires a browser supporting Web Speech Recognition", "error");
      return;
    }

    if (isListening && recognition) {
      recognition.stop();
      setListeningState(false);
      return;
    }

    try {
      recognition = new SpeechRecognition();
      const chosenLang = langSelect?.value || "en-IN";
      recognition.lang = VOICE_LOCALE_MAP[chosenLang] || chosenLang;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.continuous = false;

      recognition.onstart = () => {
        setListeningState(true);
        showToast(`Listening (${recognition.lang})... speak your query`, "info");
      };

      recognition.onresult = event => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim() || "";
        setListeningState(false);
        if (!transcript) return;
        input.value = transcript;
        input.focus();
        showToast(`Voice query: "${transcript}"`, "success");
        onResult?.(transcript, recognition.lang);
      };

      recognition.onerror = event => {
        setListeningState(false);
        const reason = event?.error || "unavailable";
        if (reason !== "aborted") {
          showToast(`Voice search error: ${reason}`, "error");
        }
      };

      recognition.onend = () => {
        if (isListening) setListeningState(false);
      };

      recognition.start();
    } catch (err) {
      setListeningState(false);
      showToast(err.message || "Unable to start voice search", "error");
    }
  });

  return {
    stop: () => {
      if (recognition && isListening) recognition.stop();
      setListeningState(false);
    }
  };
}
