/**
 * Local Ollama chat completion provider (supports non-streaming and NDJSON streaming).
 */
export const ollamaProvider = {
  name: "ollama",
  defaultModel: "llama3.2:3b",
  defaultBaseUrl: "http://127.0.0.1:11434",

  async generate({
    systemPrompt,
    userPrompt,
    model,
    baseUrl,
    timeoutMs = 20000,
    temperature = 0.2,
    fetchImpl = globalThis.fetch
  }) {
    const root = (baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const endpoint = /\/api\/chat$/i.test(root) ? root : `${root}/api/chat`;
    const activeModel = model || this.defaultModel;

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        model: activeModel,
        stream: false,
        options: { temperature },
        messages: [
          ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
          { role: "user", content: userPrompt }
        ]
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error || `Ollama request failed (HTTP ${response.status})`);
    }

    const text = String(data?.message?.content || data?.response || "").trim();
    if (!text) {
      throw new Error("Ollama returned an empty response");
    }

    return { text, provider: this.name, model: activeModel, fallback: false };
  },

  async stream(
    {
      systemPrompt,
      userPrompt,
      model,
      baseUrl,
      timeoutMs = 20000,
      temperature = 0.2,
      fetchImpl = globalThis.fetch
    },
    onChunk
  ) {
    const root = (baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const endpoint = /\/api\/chat$/i.test(root) ? root : `${root}/api/chat`;
    const activeModel = model || this.defaultModel;

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson, application/json" },
      body: JSON.stringify({
        model: activeModel,
        stream: true,
        options: { temperature },
        messages: [
          ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
          { role: "user", content: userPrompt }
        ]
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new Error(errBody?.error || `Ollama stream failed (HTTP ${response.status})`);
    }

    if (!response.body || typeof response.body.getReader !== "function") {
      const data = await response.json().catch(() => ({}));
      const text = String(data?.message?.content || data?.response || "").trim();
      if (text && onChunk) await onChunk(text);
      return { text, provider: this.name, model: activeModel, fallback: false };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          const delta = parsed?.message?.content || parsed?.response || "";
          if (delta) {
            fullText += delta;
            if (onChunk) await onChunk(delta);
          }
        } catch {
          // Ignore incomplete JSON fragments
        }
      }
    }

    if (buffer.trim()) {
      try {
        const parsed = JSON.parse(buffer.trim());
        const delta = parsed?.message?.content || parsed?.response || "";
        if (delta) {
          fullText += delta;
          if (onChunk) await onChunk(delta);
        }
      } catch {
        // Ignore trailing noise
      }
    }

    if (!fullText.trim()) {
      throw new Error("Ollama stream completed with empty output");
    }

    return { text: fullText.trim(), provider: this.name, model: activeModel, fallback: false };
  }
};
