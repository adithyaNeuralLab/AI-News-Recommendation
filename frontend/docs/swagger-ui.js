function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

let loadedSpec = null;

function renderEndpoints(filterText = "") {
  const root = document.getElementById("docsRoot");
  if (!root || !loadedSpec) return;

  const q = String(filterText || "").trim().toLowerCase();
  const grouped = new Map();
  const tagDescMap = new Map((loadedSpec.tags || []).map(t => [t.name, t.description || ""]));

  let totalOps = 0;
  for (const [pathStr, methods] of Object.entries(loadedSpec.paths || {})) {
    for (const [method, op] of Object.entries(methods || {})) {
      const m = method.toLowerCase();
      if (!["get", "post", "put", "patch", "delete"].includes(m)) continue;
      const hay = `${m} ${pathStr} ${op.summary || ""} ${(op.tags || []).join(" ")}`.toLowerCase();
      if (q && !hay.includes(q)) continue;

      const tag = (op.tags && op.tags[0]) || "General";
      if (!grouped.has(tag)) grouped.set(tag, []);
      grouped.get(tag).push({ method: m, path: pathStr, op });
      totalOps += 1;
    }
  }

  const statsEl = document.getElementById("docsStatsPill");
  if (statsEl) {
    statsEl.textContent = `OpenAPI ${loadedSpec.openapi} • v${loadedSpec.info?.version || ""} • ${totalOps} operation(s)`;
  }

  if (!grouped.size) {
    root.innerHTML = `<section class="docs-tag-section"><p>No endpoints match "${esc(filterText)}".</p></section>`;
    return;
  }

  root.innerHTML = Array.from(grouped.entries())
    .map(([tag, ops]) => {
      const opsHtml = ops
        .map(({ method, path, op }, idx) => {
          const opId = `op_${tag.replace(/\W+/g, "_")}_${idx}`;
          const paramsHtml = (op.parameters || []).length
            ? `<div class="docs-summary">Parameters: ${(op.parameters || [])
                .map(p => `<code>${esc(p.name)}</code> (${esc(p.in)}${p.required ? ", required" : ""})`)
                .join(" &bull; ")}</div>`
            : "";
          return `
            <details class="docs-op">
              <summary>
                <span class="docs-method docs-method-${esc(method)}">${esc(method)}</span>
                <span class="docs-path">${esc(path)}</span>
                <span class="docs-summary">${esc(op.summary || "")}</span>
              </summary>
              <div class="docs-op-body">
                ${paramsHtml}
                ${method === "get"
                  ? `<div class="docs-try-row">
                      <input type="text" id="${esc(opId)}_url" value="${esc(path)}" aria-label="Request URL for ${esc(path)}">
                      <button type="button" class="docs-btn docs-btn-primary" data-try-id="${esc(opId)}">Try it out</button>
                    </div>
                    <pre id="${esc(opId)}_out" class="docs-response-pre" hidden></pre>`
                  : `<div class="docs-summary">Write endpoint — invoke with <code>X-API-Key</code> (write scope) or session cookie + <code>X-CSRF-Token</code>.</div>`}
              </div>
            </details>
          `;
        })
        .join("");

      return `
        <section class="docs-tag-section">
          <h2>${esc(tag)}</h2>
          <p class="docs-tag-desc">${esc(tagDescMap.get(tag) || "")}</p>
          ${opsHtml}
        </section>
      `;
    })
    .join("");
}

async function runTryRequest(opId) {
  const input = document.getElementById(`${opId}_url`);
  const pre = document.getElementById(`${opId}_out`);
  const apiKey = document.getElementById("docsApiKeyInput")?.value.trim() || "";
  if (!input || !pre) return;

  const url = input.value.trim();
  if (!url.startsWith("/")) {
    pre.hidden = false;
    pre.textContent = "Relative /api/v1/... URL required.";
    return;
  }

  pre.hidden = false;
  pre.textContent = "Sending request...";

  const headers = { Accept: "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;

  try {
    const started = performance.now();
    const res = await fetch(url, { headers, credentials: "same-origin" });
    const ms = Math.round(performance.now() - started);
    const rateInfo = [
      res.headers.get("x-ratelimit-plan") ? `Plan: ${res.headers.get("x-ratelimit-plan")}` : "",
      res.headers.get("x-ratelimit-remaining") !== null
        ? `Remaining: ${res.headers.get("x-ratelimit-remaining")}/${res.headers.get("x-ratelimit-limit")}`
        : ""
    ]
      .filter(Boolean)
      .join(" | ");

    const text = await res.text();
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // XML / plain-text response
    }
    pre.textContent = `HTTP ${res.status} (${ms} ms)${rateInfo ? ` — ${rateInfo}` : ""}\n\n${formatted.slice(0, 6000)}`;
  } catch (err) {
    pre.textContent = `Request failed: ${err.message}`;
  }
}

async function initDocs() {
  try {
    const res = await fetch("/api/docs/openapi.json");
    loadedSpec = await res.json();
    document.getElementById("apiTitle").textContent = `${loadedSpec.info?.title || "AI NewsHub API"} v${loadedSpec.info?.version || ""}`;
    document.getElementById("apiDescription").textContent = loadedSpec.info?.description || "";
    renderEndpoints("");
  } catch (err) {
    document.getElementById("docsRoot").innerHTML = `<section class="docs-tag-section"><p>Failed to load OpenAPI spec: ${esc(err.message)}</p></section>`;
  }

  document.getElementById("docsSearchInput")?.addEventListener("input", e => {
    renderEndpoints(e.target.value);
  });

  document.getElementById("docsRoot")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-try-id]");
    if (btn) runTryRequest(btn.dataset.tryId);
  });
}

initDocs();
