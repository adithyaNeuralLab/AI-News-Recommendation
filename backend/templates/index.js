import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const templateCache = new Map();

export function escapeTemplateHtml(value = "") {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function loadRawTemplate(fileName) {
  if (templateCache.has(fileName)) return templateCache.get(fileName);
  const fullPath = path.join(__dirname, fileName);
  const content = fs.readFileSync(fullPath, "utf8");
  templateCache.set(fileName, content);
  return content;
}

/**
 * Render an HTML + plain-text email template pair from backend/templates/.
 * Variables listed in `rawHtmlKeys` are inserted as trusted pre-escaped HTML fragments.
 */
export function renderEmailTemplate(name, vars = {}, { rawHtmlKeys = [] } = {}) {
  const rawSet = new Set(rawHtmlKeys);
  let html = loadRawTemplate(`${name}.html`);
  let text = loadRawTemplate(`${name}.txt`);

  for (const [key, value] of Object.entries(vars)) {
    const strVal = String(value ?? "");
    const htmlVal = rawSet.has(key) ? strVal : escapeTemplateHtml(strVal);
    html = html.replaceAll(`{{${key}}}`, htmlVal);
    text = text.replaceAll(`{{${key}}}`, strVal);
  }

  return { html, text };
}
