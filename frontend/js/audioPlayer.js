import { api } from "./api.js";
import { escapeHtml } from "./sanitize.js";
import { showToast } from "./toast.js";

let currentBriefing = null;
let currentChapterIndex = 0;
let isPlaying = false;
let isPaused = false;
let sleepTimerId = null;
let sleepEndsAt = 0;
let sleepCountdownId = null;
let activeAudioEl = null;
let wired = false;

function getEls() {
  return {
    bar: document.getElementById("audioMiniPlayer"),
    title: document.getElementById("audioPlayerTitle"),
    chapterLabel: document.getElementById("audioPlayerChapterLabel"),
    chaptersEl: document.getElementById("audioPlayerChapters"),
    playPauseBtn: document.getElementById("audioPlayPauseBtn"),
    prevBtn: document.getElementById("audioPrevBtn"),
    nextBtn: document.getElementById("audioNextBtn"),
    stopBtn: document.getElementById("audioStopBtn"),
    sleepSelect: document.getElementById("audioSleepTimer"),
    sleepStatus: document.getElementById("audioSleepStatus"),
    transcriptLink: document.getElementById("audioTranscriptLink")
  };
}

function updateMediaSession(chapter) {
  if (!("mediaSession" in navigator) || !currentBriefing || !chapter) return;
  try {
    if (typeof window.MediaMetadata === "function") {
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: chapter.title,
        artist: chapter.source || "AI NewsHub Audio Briefing",
        album: currentBriefing.title || "AI NewsHub Daily Briefing",
        artwork: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }
        ]
      });
    }
    navigator.mediaSession.playbackState = isPlaying ? (isPaused ? "paused" : "playing") : "none";
    navigator.mediaSession.setActionHandler("play", () => togglePlayPause());
    navigator.mediaSession.setActionHandler("pause", () => togglePlayPause());
    navigator.mediaSession.setActionHandler("previoustrack", () => playChapter(currentChapterIndex - 1));
    navigator.mediaSession.setActionHandler("nexttrack", () => playChapter(currentChapterIndex + 1));
    navigator.mediaSession.setActionHandler("stop", () => stopAudioBriefing());
  } catch {
    // Some browsers restrict partial Media Session action handlers
  }
}

function clearSleepTimer() {
  if (sleepTimerId) {
    clearTimeout(sleepTimerId);
    sleepTimerId = null;
  }
  if (sleepCountdownId) {
    clearInterval(sleepCountdownId);
    sleepCountdownId = null;
  }
  sleepEndsAt = 0;
  const { sleepStatus } = getEls();
  if (sleepStatus) sleepStatus.textContent = "";
}

function setSleepTimerMinutes(minutes) {
  clearSleepTimer();
  const mins = Number.parseInt(minutes, 10) || 0;
  if (mins <= 0) return;

  sleepEndsAt = Date.now() + mins * 60 * 1000;
  sleepTimerId = setTimeout(() => {
    stopAudioBriefing();
    showToast("Sleep timer reached — audio briefing stopped", "info");
  }, mins * 60 * 1000);

  const updateLabel = () => {
    const { sleepStatus } = getEls();
    if (!sleepStatus) return;
    const remSec = Math.max(0, Math.ceil((sleepEndsAt - Date.now()) / 1000));
    const m = Math.floor(remSec / 60);
    const s = remSec % 60;
    sleepStatus.textContent = `Sleep in ${m}:${String(s).padStart(2, "0")}`;
  };
  updateLabel();
  sleepCountdownId = setInterval(updateLabel, 1000);
}

function stopNativePlayback() {
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl.src = "";
    activeAudioEl = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function renderPlayerUi() {
  const els = getEls();
  if (!els.bar || !currentBriefing) return;

  const chapters = currentBriefing.chapters || [];
  const active = chapters[currentChapterIndex] || chapters[0];

  els.bar.hidden = false;
  if (els.title) {
    els.title.textContent = `${currentBriefing.title} (${currentBriefing.totalDurationFormatted || "0:00"})`;
  }
  if (els.chapterLabel && active) {
    els.chapterLabel.textContent = `Chapter ${currentChapterIndex + 1}/${chapters.length} · ${active.startTimestamp} · ${active.title}`;
  }
  if (els.playPauseBtn) {
    els.playPauseBtn.textContent = isPlaying && !isPaused ? "Pause" : "Play";
  }
  if (els.prevBtn) els.prevBtn.disabled = currentChapterIndex <= 0;
  if (els.nextBtn) els.nextBtn.disabled = currentChapterIndex >= chapters.length - 1;

  if (els.transcriptLink) {
    els.transcriptLink.href = api.getAudioTranscriptUrl(currentBriefing.userId, currentBriefing.period);
  }

  if (els.chaptersEl) {
    els.chaptersEl.innerHTML = chapters
      .map((ch, idx) => {
        const cls = idx === currentChapterIndex ? "chip audio-chapter-chip is-active" : "chip audio-chapter-chip";
        return `<button type="button" class="${cls}" data-audio-chapter="${escapeHtml(idx)}">[${escapeHtml(ch.startTimestamp)}] ${escapeHtml(ch.title)}</button>`;
      })
      .join("");
  }
}

async function playChapter(index) {
  if (!currentBriefing || !Array.isArray(currentBriefing.chapters)) return;
  const chapters = currentBriefing.chapters;
  if (index < 0 || index >= chapters.length) {
    isPlaying = false;
    isPaused = false;
    renderPlayerUi();
    return;
  }

  stopNativePlayback();
  currentChapterIndex = index;
  isPlaying = true;
  isPaused = false;
  const chapter = chapters[index];
  renderPlayerUi();
  updateMediaSession(chapter);

  // Optional server-side Piper TTS hook when configured on backend
  if (currentBriefing.tts?.piperConfigured) {
    try {
      const synth = await api.synthesizeAudio({ text: chapter.text });
      if (synth?.available && synth.audioBase64) {
        const audio = new Audio(`data:${synth.contentType || "audio/wav"};base64,${synth.audioBase64}`);
        activeAudioEl = audio;
        audio.onended = () => {
          if (currentChapterIndex + 1 < chapters.length) {
            playChapter(currentChapterIndex + 1);
          } else {
            isPlaying = false;
            renderPlayerUi();
          }
        };
        await audio.play();
        return;
      }
    } catch {
      // Gracefully fall back to browser Web Speech API
    }
  }

  if (!("speechSynthesis" in window)) {
    showToast("Browser speech synthesis unavailable; use Download Transcript instead.", "info");
    return;
  }

  const utterance = new SpeechSynthesisUtterance(chapter.text);
  utterance.lang = "en-US";
  utterance.rate = 1.0;
  utterance.addEventListener("end", () => {
    if (!isPlaying) return;
    if (currentChapterIndex + 1 < chapters.length) {
      playChapter(currentChapterIndex + 1);
    } else {
      isPlaying = false;
      isPaused = false;
      renderPlayerUi();
      showToast("Daily audio briefing finished", "success");
    }
  });
  utterance.addEventListener("error", () => {
    isPlaying = false;
    renderPlayerUi();
  });
  window.speechSynthesis.speak(utterance);
}

function togglePlayPause() {
  if (!currentBriefing) return;

  if (activeAudioEl) {
    if (activeAudioEl.paused) {
      activeAudioEl.play().catch(() => {});
      isPaused = false;
      isPlaying = true;
    } else {
      activeAudioEl.pause();
      isPaused = true;
    }
    renderPlayerUi();
    updateMediaSession(currentBriefing.chapters?.[currentChapterIndex]);
    return;
  }

  if (!("speechSynthesis" in window)) return;
  if (isPlaying && !isPaused) {
    window.speechSynthesis.pause();
    isPaused = true;
  } else if (isPlaying && isPaused) {
    window.speechSynthesis.resume();
    isPaused = false;
  } else {
    playChapter(currentChapterIndex);
    return;
  }
  renderPlayerUi();
  updateMediaSession(currentBriefing.chapters?.[currentChapterIndex]);
}

export function stopAudioBriefing() {
  stopNativePlayback();
  clearSleepTimer();
  isPlaying = false;
  isPaused = false;
  const { bar, sleepSelect } = getEls();
  if (sleepSelect) sleepSelect.value = "0";
  if (bar) bar.hidden = true;
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = "none";
    } catch {
      // ignore
    }
  }
}

function ensureWired() {
  if (wired) return;
  wired = true;
  const els = getEls();
  els.playPauseBtn?.addEventListener("click", () => togglePlayPause());
  els.prevBtn?.addEventListener("click", () => playChapter(currentChapterIndex - 1));
  els.nextBtn?.addEventListener("click", () => playChapter(currentChapterIndex + 1));
  els.stopBtn?.addEventListener("click", () => stopAudioBriefing());
  els.sleepSelect?.addEventListener("change", e => setSleepTimerMinutes(e.target.value));
  els.chaptersEl?.addEventListener("click", e => {
    const btn = e.target.closest("[data-audio-chapter]");
    if (!btn) return;
    const idx = Number.parseInt(btn.dataset.audioChapter, 10);
    if (Number.isFinite(idx)) playChapter(idx);
  });
}

/**
 * Load and start playing the podcast-style Daily Audio Briefing in the persistent mini-player.
 */
export async function startAudioBriefing(userId, period = "") {
  ensureWired();
  try {
    showToast("Generating podcast-style audio briefing...", "info");
    currentBriefing = await api.getAudioBriefing(userId, period);
    currentChapterIndex = 0;
    renderPlayerUi();
    await playChapter(0);
  } catch (err) {
    showToast(err.message || "Could not start audio briefing", "error");
  }
}
