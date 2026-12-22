import { showToast } from "./toast.js";
import { trackShareSignal } from "./implicitTracker.js";

let currentCardArticle = null;

function wrapCanvasText(ctx, text, maxWidth, maxLines = 4) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) {
      line = test;
    } else {
      if (line) lines.push(line);
      line = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -3)}...`;
  }
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function credBadgeColor(label = "") {
  if (label === "Verified") return "#16a34a";
  if (label === "Corroborated") return "#2563eb";
  if (label === "Needs Review") return "#d97706";
  return "#dc2626";
}

/**
 * Draw a 1200x630 editorial summary card onto a <canvas> ready for PNG export.
 */
export function renderSummaryCardToCanvas(canvas, article) {
  if (!canvas || !article) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const W = 1200;
  const H = 630;
  canvas.width = W;
  canvas.height = H;

  // Gradient editorial backdrop
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, "#0f172a");
  grad.addColorStop(0.55, "#1e293b");
  grad.addColorStop(1, "#1d4ed8");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Inner glass frame
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.strokeStyle = "rgba(147, 197, 253, 0.35)";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 44, 44, W - 88, H - 88, 24);
  ctx.fill();
  ctx.stroke();

  // Top brand & category bar
  const readMins = article.fullText?.readingTimeMinutes || article.readingTimeMinutes || 1;
  ctx.fillStyle = "#93c5fd";
  ctx.font = "700 22px system-ui, -apple-system, sans-serif";
  ctx.fillText(
    `AI NEWSHUB  •  ${String(article.category || "General").toUpperCase()}  •  ${readMins} MIN READ`,
    84,
    108
  );

  // Credibility pill badge
  const cred = article.credibility || { label: "Corroborated", score: 80 };
  const credText = `Credibility: ${cred.label} (${cred.score}/100)`;
  ctx.font = "700 20px system-ui, -apple-system, sans-serif";
  const pillW = Math.min(440, ctx.measureText(credText).width + 44);
  ctx.fillStyle = credBadgeColor(cred.label);
  drawRoundedRect(ctx, 84, 130, pillW, 42, 21);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.fillText(credText, 106, 158);

  // Bias badge beside credibility
  const biasLabel = article.bias?.label || "Factual / Neutral";
  const biasText = `Tone: ${biasLabel}`;
  const biasW = Math.min(340, ctx.measureText(biasText).width + 36);
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  drawRoundedRect(ctx, 100 + pillW, 130, biasW, 42, 21);
  ctx.fill();
  ctx.fillStyle = "#e2e8f0";
  ctx.fillText(biasText, 118 + pillW, 158);

  // Headline
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 42px system-ui, -apple-system, sans-serif";
  const titleLines = wrapCanvasText(ctx, article.title || "Untitled Story", W - 168, 3);
  let y = 236;
  for (const line of titleLines) {
    ctx.fillText(line, 84, y);
    y += 54;
  }

  // Summary
  ctx.fillStyle = "#cbd5e1";
  ctx.font = "400 24px system-ui, -apple-system, sans-serif";
  const summaryText = article.summaries?.short || article.description || "";
  const sumLines = wrapCanvasText(ctx, summaryText, W - 168, 3);
  y += 14;
  for (const line of sumLines) {
    ctx.fillText(line, 84, y);
    y += 36;
  }

  // Footer source line
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 20px system-ui, -apple-system, sans-serif";
  ctx.fillText(
    `Source: ${article.source || "Unknown"}  •  ${article.author || "Staff Reporter"}`,
    84,
    H - 78
  );
}

/**
 * Open the Shareable Summary Card modal, render Canvas PNG preview, and wire download/copy actions.
 */
export function openShareCardModal(article) {
  const modal = document.getElementById("shareCardModal");
  const canvas = document.getElementById("shareCardCanvas");
  const svgLink = document.getElementById("shareCardSvgLink");
  if (!modal || !canvas || !article) return;

  currentCardArticle = article;
  renderSummaryCardToCanvas(canvas, article);

  if (svgLink) {
    svgLink.href = `/api/v1/reading/articles/${encodeURIComponent(article.newsId)}/share-card.svg`;
  }

  if (!modal.open) modal.showModal();
}

export function initShareCardModal() {
  const downloadBtn = document.getElementById("downloadShareCardBtn");
  const copyCaptionBtn = document.getElementById("copyShareCaptionBtn");
  const canvas = document.getElementById("shareCardCanvas");

  downloadBtn?.addEventListener("click", () => {
    if (!canvas || !currentCardArticle) return;
    const dataUrl = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `ai-newshub-${currentCardArticle.newsId || "story"}.png`;
    a.click();
    trackShareSignal(currentCardArticle.newsId);
    showToast("Downloaded shareable summary card (PNG)", "success");
  });

  copyCaptionBtn?.addEventListener("click", async () => {
    if (!currentCardArticle) return;
    const cred = currentCardArticle.credibility || { label: "Corroborated", score: 80 };
    const caption = `${currentCardArticle.title}\n${currentCardArticle.summaries?.short || currentCardArticle.description || ""}\nCredibility: ${cred.label} (${cred.score}/100) — via AI NewsHub`;
    try {
      await navigator.clipboard.writeText(caption);
      trackShareSignal(currentCardArticle.newsId);
      showToast("Summary caption copied to clipboard", "success");
    } catch {
      showToast("Copy unavailable in this browser context", "info");
    }
  });
}
