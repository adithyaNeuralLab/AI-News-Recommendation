import News from "../models/News.js";
import User from "../models/User.js";
import { generateUserDigest } from "./digestService.js";
import { llmClient } from "./llm/llmClient.js";
import {
  INJECTION_DEFENSE_SYSTEM_RULE,
  stripInjectedInstructions,
  wrapUntrustedArticle
} from "./llm/promptGuard.js";
import { CACHE_TTLS, cacheService } from "./cacheService.js";
import { logger } from "../utils/logger.js";

let customPiperFetchImpl = null;

export function setPiperFetchImpl(fn) {
  customPiperFetchImpl = typeof fn === "function" ? fn : null;
}

export function resetAudioBriefingService() {
  customPiperFetchImpl = null;
}

export function getTtsConfig() {
  const provider = String(process.env.TTS_PROVIDER || "browser").trim().toLowerCase() === "piper"
    ? "piper"
    : "browser";
  const piperUrl = String(process.env.PIPER_TTS_URL || "").trim();
  const voice = String(process.env.PIPER_VOICE || "en_US-lessac-medium").trim();
  return {
    provider,
    piperConfigured: provider === "piper" && Boolean(piperUrl),
    voice
  };
}

export function formatTimestamp(totalSeconds = 0) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function estimateSpeechSeconds(text = "") {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean).length;
  // Average natural podcast narration rate ~145 wpm (~2.42 words/sec)
  return Math.max(6, Math.round(words / 2.42));
}

function buildDeterministicChapters(userName, period, stories) {
  const cleanName = stripInjectedInstructions(userName || "Listener").sanitized || "Listener";
  const slotLabel = period === "evening" ? "Evening" : "Morning";
  const dateLabel = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric"
  });

  const rawChapters = [];

  const headlineList = stories
    .slice(0, 3)
    .map(s => stripInjectedInstructions(s.title).sanitized)
    .filter(Boolean)
    .join("; ");

  rawChapters.push({
    id: "intro",
    kind: "intro",
    title: `Welcome & ${slotLabel} Headlines`,
    newsId: "",
    source: "AI NewsHub Studio",
    category: "Briefing",
    text: `Welcome to your AI NewsHub ${slotLabel} Audio Briefing for ${dateLabel}, ${cleanName}. In the next few minutes we cover ${stories.length} top stories tailored to your interests${headlineList ? `, including: ${headlineList}` : ""}. Let's dive right in.`
  });

  stories.forEach((story, idx) => {
    const num = idx + 1;
    const cleanTitle = stripInjectedInstructions(story.title || "Untitled story").sanitized;
    const cleanSummary = stripInjectedInstructions(
      story.summaryShort || story.summaries?.short || story.description || cleanTitle
    ).sanitized;
    const source = stripInjectedInstructions(story.source || "Verified Desk").sanitized;
    const cred = story.credibilityLabel || story.credibility?.label || "Corroborated";

    const transition = num === 1
      ? "Starting with our lead story."
      : num === stories.length
        ? "And for our final headline today."
        : `Next up, story number ${num}.`;

    rawChapters.push({
      id: `story-${num}`,
      kind: "story",
      title: `Story ${num}: ${cleanTitle}`,
      newsId: story.newsId || "",
      source,
      category: story.category || "General",
      text: `${transition} From ${source}, rated ${cred}: ${cleanTitle}. ${cleanSummary}`
    });
  });

  rawChapters.push({
    id: "outro",
    kind: "outro",
    title: "Wrap-Up & Sign-Off",
    newsId: "",
    source: "AI NewsHub Studio",
    category: "Briefing",
    text: `That wraps up your ${slotLabel} Audio Briefing on AI NewsHub. Open any chapter in the app to explore full analysis, source comparisons, or shareable explainers. Stay informed, ${cleanName}, and we'll see you at the next briefing.`
  });

  return attachChapterTimestamps(rawChapters);
}

function attachChapterTimestamps(rawChapters) {
  let cursor = 0;
  const chapters = rawChapters.map(ch => {
    const durationSec = estimateSpeechSeconds(ch.text);
    const startSec = cursor;
    const endSec = cursor + durationSec;
    cursor = endSec;
    return {
      ...ch,
      durationSec,
      startSec,
      endSec,
      startTimestamp: formatTimestamp(startSec)
    };
  });

  const transcriptLines = [
    "# AI NewsHub Daily Audio Briefing Transcript",
    `Generated: ${new Date().toISOString()}`,
    `Total Estimated Duration: ${formatTimestamp(cursor)}`,
    ""
  ];

  for (const ch of chapters) {
    transcriptLines.push(`[${ch.startTimestamp}] ${ch.title}`);
    transcriptLines.push(ch.text);
    transcriptLines.push("");
  }

  return {
    chapters,
    totalDurationSeconds: cursor,
    totalDurationFormatted: formatTimestamp(cursor),
    scriptText: chapters.map(ch => ch.text).join("\n\n"),
    transcript: transcriptLines.join("\n")
  };
}

function parseLlmPodcastSegments(llmText, baselineChapters) {
  const lines = String(llmText || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const segments = new Map();
  let activeKey = null;

  for (const line of lines) {
    const introMatch = line.match(/^\[?INTRO\]?\s*[:\-]\s*(.*)$/i);
    const storyMatch = line.match(/^\[?STORY\s*(\d+)\]?\s*[:\-]\s*(.*)$/i);
    const outroMatch = line.match(/^\[?OUTRO\]?\s*[:\-]\s*(.*)$/i);

    if (introMatch) {
      activeKey = "intro";
      segments.set(activeKey, introMatch[1] || "");
    } else if (storyMatch) {
      activeKey = `story-${storyMatch[1]}`;
      segments.set(activeKey, storyMatch[2] || "");
    } else if (outroMatch) {
      activeKey = "outro";
      segments.set(activeKey, outroMatch[1] || "");
    } else if (activeKey) {
      segments.set(activeKey, `${segments.get(activeKey)} ${line}`.trim());
    }
  }

  if (segments.size < 2) return null;

  return baselineChapters.map(ch => {
    const polished = segments.get(ch.id);
    if (polished && polished.length >= 25) {
      return { ...ch, text: stripInjectedInstructions(polished).sanitized };
    }
    return ch;
  });
}

/**
 * Generate a podcast-style daily audio briefing (intro, 5 stories, outro) with
 * chapter markers, downloadable transcript, and optional LLM script polish.
 */
export async function generateAudioBriefing(
  userId,
  { period = "", useLlm = true, skipCache = false, llmOverrides = {} } = {}
) {
  const hour = new Date().getHours();
  const resolvedPeriod = period === "morning" || period === "evening"
    ? period
    : (hour < 14 ? "morning" : "evening");

  const computeBriefing = async () => {
    const user = await User.findOne({ userId }).select("userId name interests").lean();
    const digest = await generateUserDigest(userId, resolvedPeriod);

    let stories = [];
    if (digest && Array.isArray(digest.items) && digest.items.length > 0) {
      stories = digest.items.slice(0, 5);
    } else {
      const latest = await News.find({ moderationStatus: { $ne: "unpublished" } })
        .sort({ publishedAt: -1 })
        .limit(5)
        .lean();
      stories = latest.map((a, idx) => ({
        rank: idx + 1,
        newsId: a.newsId,
        title: a.title,
        category: a.category,
        source: a.source,
        summaryShort: a.summaries?.short || a.description || a.title,
        credibilityLabel: a.credibility?.label || "Corroborated"
      }));
    }

    const userName = user?.name || "Listener";
    const baseline = buildDeterministicChapters(userName, resolvedPeriod, stories);

    let finalChapters = baseline.chapters;
    let provider = "local-broadcast";
    let model = "deterministic-script";
    let fallback = true;

    const llmCfg = llmClient.getConfig(llmOverrides);
    if (useLlm && llmCfg.provider !== "none" && stories.length > 0) {
      const wrappedBlocks = stories
        .map((s, idx) => wrapUntrustedArticle(
          {
            newsId: s.newsId,
            title: s.title,
            description: s.summaryShort,
            source: s.source,
            category: s.category
          },
          idx + 1
        ).block)
        .join("\n\n");

      const llmRes = await llmClient.generate({
        systemPrompt: [
          "You are a crisp, engaging public-radio news anchor producing a daily 5-story podcast briefing for AI NewsHub.",
          "Return plain spoken prose labeled exactly as INTRO:, STORY 1:, STORY 2:, ..., OUTRO: (2-3 spoken sentences per section).",
          "Stick strictly to facts in the source articles.",
          INJECTION_DEFENSE_SYSTEM_RULE
        ].join(" "),
        userPrompt: `Listener name: ${userName}. Edition: ${resolvedPeriod}.\n\nStories:\n${wrappedBlocks}`,
        taskType: "audio_briefing",
        userId: userId || "anonymous",
        temperature: 0.35,
        maxTokens: 750,
        skipCache,
        ...llmOverrides
      });

      if (!llmRes.fallback && llmRes.text) {
        const parsed = parseLlmPodcastSegments(llmRes.text, baseline.chapters);
        if (parsed) {
          finalChapters = parsed;
          provider = llmRes.provider;
          model = llmRes.model;
          fallback = false;
        }
      }
    }

    const finalized = attachChapterTimestamps(finalChapters);
    const slotLabel = resolvedPeriod === "evening" ? "Evening" : "Morning";

    return {
      userId,
      title: `AI NewsHub ${slotLabel} Audio Briefing`,
      period: resolvedPeriod,
      generatedAt: new Date().toISOString(),
      storyCount: stories.length,
      chapterCount: finalized.chapters.length,
      totalDurationSeconds: finalized.totalDurationSeconds,
      totalDurationFormatted: finalized.totalDurationFormatted,
      chapters: finalized.chapters,
      scriptText: finalized.scriptText,
      transcript: finalized.transcript,
      provider,
      model,
      fallback,
      tts: getTtsConfig()
    };
  };

  if (skipCache) {
    return computeBriefing();
  }

  const cacheKey = `audio-briefing:${userId}:${resolvedPeriod}:${useLlm ? "llm" : "local"}`;
  const { value } = await cacheService.wrap(
    cacheKey,
    computeBriefing,
    { ttlSeconds: CACHE_TTLS.digest, tags: ["digests", "news", `user:${userId}`] }
  );

  return value;
}

/**
 * Optional server-side TTS synthesis hook (Piper HTTP server behind TTS_PROVIDER=piper).
 * Gracefully falls back to browser Web Speech TTS when unconfigured or unreachable.
 */
export async function synthesizeWithPiper(text, { voice = "" } = {}) {
  const cfg = getTtsConfig();
  const cleanText = String(text || "").trim().slice(0, 4000);
  if (!cleanText) {
    return {
      provider: "browser",
      available: false,
      fallback: true,
      message: "Empty text cannot be synthesized."
    };
  }

  const piperUrl = String(process.env.PIPER_TTS_URL || "").trim();
  if (!cfg.piperConfigured || !piperUrl) {
    return {
      provider: "browser",
      available: false,
      fallback: true,
      message: "Server-side Piper TTS is disabled. Set TTS_PROVIDER=piper and PIPER_TTS_URL to enable; using browser Web Speech TTS."
    };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(piperUrl);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("PIPER_TTS_URL must use http or https");
    }
  } catch (err) {
    return {
      provider: "browser",
      available: false,
      fallback: true,
      message: `Invalid PIPER_TTS_URL: ${err.message}`
    };
  }

  try {
    const fetcher = customPiperFetchImpl || globalThis.fetch;
    const response = await fetcher(parsedUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "audio/wav, application/octet-stream" },
      body: JSON.stringify({ text: cleanText, voice: voice || cfg.voice }),
      signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
      throw new Error(`Piper TTS responded with HTTP ${response.status}`);
    }

    const buf = Buffer.from(await response.arrayBuffer());
    return {
      provider: "piper",
      available: true,
      fallback: false,
      voice: voice || cfg.voice,
      contentType: response.headers?.get?.("content-type") || "audio/wav",
      audioBase64: buf.toString("base64"),
      byteLength: buf.length
    };
  } catch (err) {
    logger.warn("piper_tts_fallback", { error: err.message });
    return {
      provider: "browser",
      available: false,
      fallback: true,
      message: `Piper TTS unavailable (${err.message}); falling back to browser TTS.`
    };
  }
}
