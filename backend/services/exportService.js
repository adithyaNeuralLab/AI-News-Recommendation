/**
 * Export collections and reading highlights to clean Markdown (.md) or standards-compliant PDF 1.4 (.pdf)
 * with zero external binary dependencies.
 */

function escapePdfText(str = "") {
  return String(str || "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)");
}

function wrapLine(text = "", maxChars = 84) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length === 0) return [""];
  const lines = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generate a lightweight, valid multi-page PDF 1.4 buffer from structured heading/body lines.
 */
export function generateSimplePdfBuffer({ title = "AI NewsHub Export", lines = [] } = {}) {
  const allLines = [];
  allLines.push({ text: title, bold: true });
  allLines.push({ text: `Generated: ${new Date().toISOString()}`, bold: false });
  allLines.push({ text: "", bold: false });

  for (const raw of lines) {
    if (typeof raw === "string") {
      for (const wrapped of wrapLine(raw, 86)) {
        allLines.push({ text: wrapped, bold: false });
      }
    } else {
      for (const wrapped of wrapLine(raw.text || "", raw.bold ? 74 : 86)) {
        allLines.push({ text: wrapped, bold: Boolean(raw.bold) });
      }
    }
  }

  const linesPerPage = 46;
  const pages = [];
  for (let i = 0; i < allLines.length; i += linesPerPage) {
    pages.push(allLines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([{ text: title, bold: true }]);

  // Build PDF objects:
  // 1: Catalog, 2: Pages, 3: Helvetica Regular, 4: Helvetica Bold
  // Then for each page: Page object + Content Stream object
  const objects = [];
  const pageObjNums = [];

  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  // Placeholder for Pages object at index 1
  objects.push("");
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n");

  let nextObjNum = 5;
  for (const pageLines of pages) {
    const pageNum = nextObjNum++;
    const streamNum = nextObjNum++;
    pageObjNums.push(pageNum);

    const commands = ["BT"];
    let y = 760;
    for (const ln of pageLines) {
      const font = ln.bold ? "/F2" : "/F1";
      const size = ln.bold ? 12 : 10;
      if (ln.text) {
        commands.push(`${font} ${size} Tf 1 0 0 1 48 ${y} Tm (${escapePdfText(ln.text)}) Tj`);
      }
      y -= ln.bold ? 18 : 15;
    }
    commands.push("ET");
    const streamContent = commands.join("\n");
    const byteLen = Buffer.byteLength(streamContent, "utf8");

    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamNum} 0 R >>\nendobj\n`
    );
    objects.push(
      `${streamNum} 0 obj\n<< /Length ${byteLen} >>\nstream\n${streamContent}\nendstream\nendobj\n`
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>\nendobj\n`;

  const chunks = ["%PDF-1.4\n"];
  const offsets = [0];
  let currentOffset = Buffer.byteLength(chunks[0], "utf8");

  for (const obj of objects) {
    offsets.push(currentOffset);
    chunks.push(obj);
    currentOffset += Buffer.byteLength(obj, "utf8");
  }

  const xrefStart = currentOffset;
  chunks.push(`xref\n0 ${objects.length + 1}\n`);
  chunks.push("0000000000 65535 f \n");
  for (let i = 1; i < offsets.length; i++) {
    chunks.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  chunks.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  return Buffer.from(chunks.join(""), "utf8");
}

/**
 * Format a collection + its articles + matching user highlights as Markdown.
 */
export function buildCollectionMarkdown(collection, articles = [], annotations = []) {
  const annByNews = new Map();
  for (const ann of annotations) {
    if (!annByNews.has(ann.newsId)) annByNews.set(ann.newsId, []);
    annByNews.get(ann.newsId).push(ann);
  }

  const lines = [
    `# ${collection.name}`,
    collection.description ? `\n${collection.description}\n` : "",
    `- Articles: ${articles.length}`,
    `- Visibility: ${collection.isPublic ? `Public (/collections/${collection.slug})` : "Private"}`,
    `- Exported: ${new Date().toISOString()}`,
    ""
  ];

  articles.forEach((art, idx) => {
    lines.push(`## ${idx + 1}. ${art.title}`);
    lines.push(`- Source: ${art.source || "Unknown"} | Category: ${art.category || "General"} | Reading time: ${art.readingTimeMinutes || 1} min`);
    if (art.url && art.url !== "#") lines.push(`- URL: ${art.url}`);
    lines.push("");
    lines.push(art.summaries?.medium || art.description || "");
    lines.push("");

    const notes = annByNews.get(art.newsId) || [];
    if (notes.length > 0) {
      lines.push("### Highlights & Notes");
      for (const n of notes) {
        lines.push(`> "${n.quote}" _(${n.color})_`);
        if (n.note) lines.push(`- Note: ${n.note}`);
      }
      lines.push("");
    }
  });

  return lines.join("\n");
}

/**
 * Format a collection + its articles + highlights as PDF lines.
 */
export function buildCollectionPdf(collection, articles = [], annotations = []) {
  const annByNews = new Map();
  for (const ann of annotations) {
    if (!annByNews.has(ann.newsId)) annByNews.set(ann.newsId, []);
    annByNews.get(ann.newsId).push(ann);
  }

  const lines = [];
  if (collection.description) lines.push(collection.description);
  lines.push(`Articles: ${articles.length} | Visibility: ${collection.isPublic ? "Public" : "Private"}`);
  lines.push("");

  articles.forEach((art, idx) => {
    lines.push({ text: `${idx + 1}. ${art.title}`, bold: true });
    lines.push(`Source: ${art.source || "Unknown"} | ${art.category || "General"} | ${art.readingTimeMinutes || 1} min read`);
    lines.push(art.summaries?.short || art.description || "");
    const notes = annByNews.get(art.newsId) || [];
    for (const n of notes) {
      lines.push(`  [Highlight - ${n.color}] "${n.quote}"`);
      if (n.note) lines.push(`  Note: ${n.note}`);
    }
    lines.push("");
  });

  return generateSimplePdfBuffer({ title: `Collection: ${collection.name}`, lines });
}

/**
 * Format all user highlights & notes as Markdown or PDF.
 */
export function buildAnnotationsMarkdown(userName = "Reader", annotations = [], articleTitles = new Map()) {
  const lines = [
    `# Reading Highlights & Notes — ${userName}`,
    `- Total Highlights: ${annotations.length}`,
    `- Exported: ${new Date().toISOString()}`,
    ""
  ];

  for (const ann of annotations) {
    const title = articleTitles.get(ann.newsId) || ann.newsId;
    lines.push(`## ${title}`);
    lines.push(`> "${ann.quote}" _(${ann.color})_`);
    if (ann.note) lines.push(`- **Note**: ${ann.note}`);
    lines.push("");
  }

  return lines.join("\n");
}

export function buildAnnotationsPdf(userName = "Reader", annotations = [], articleTitles = new Map()) {
  const lines = [`Total Highlights: ${annotations.length}`, ""];
  for (const ann of annotations) {
    const title = articleTitles.get(ann.newsId) || ann.newsId;
    lines.push({ text: title, bold: true });
    lines.push(`[${ann.color}] "${ann.quote}"`);
    if (ann.note) lines.push(`Note: ${ann.note}`);
    lines.push("");
  }
  return generateSimplePdfBuffer({ title: `Reading Highlights & Notes - ${userName}`, lines });
}
