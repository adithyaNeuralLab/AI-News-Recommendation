/**
 * Anthropic Messages API provider (supports non-streaming and SSE streaming).
 */
export const anthropicProvider = {
  name: "anthropic",
  defaultModel: "claude-3-5-haiku-latest",
  defaultBaseUrl: "https://api.anthropic.com",

  async generate({
    systemPrompt,
    userPrompt,
    model,
    baseUrl,
    apiKey = "",
    timeoutMs = 20000,
    temperature = 0.2,
    maxTokens = 600,
    fetchImpl = globalThis.fetch
  }) {
    if (!apiKey) {
      throw new Error("LLM_API_KEY is required when LLM_PROVIDER=anthropic");
    }

    const root = (baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const endpoint = /\/v1\/messages$/i.test(root) ? root : `${root}/v1/messages`;
    const activeModel = model || this.defaultModel;

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: activeModel,
        max_tokens: maxTokens,
        temperature,
        ...(systemPrompt ? { system: systemPrompt } : {}),
        messages: [{ role: "user", content: userPrompt }]
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error?.message || `Anthropic request failed (HTTP ${response.status})`);
    }

    const text = Array.isArray(data?.content)
      ? data.content
          .filter(block => block?.type === "text" && block?.text)
          .map(block => block.text)
          .join("")
          .trim()
      : "";

    if (!text) {
      throw new Error("Anthropic provider returned an empty response");
    }

    return { text, provider: this.name, model: activeModel, fallback: false };
  },

  async stream(
    {
      systemPrompt,
      userPrompt,
      model,
      baseUrl,
      apiKey = "",
      timeoutMs = 20000,
      temperature = 0.2,
      maxTokens = 600,
      fetchImpl = globalThis.fetch
    },
    onChunk
  ) {
    if (!apiKey) {
      throw new Error("LLM_API_KEY is required when LLM_PROVIDER=anthropic");
    }

    const root = (baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const endpoint = /\/v1\/messages$/i.test(root) ? root : `${root}/v1/messages`;
    const activeModel = model || this.defaultModel;

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream, application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: activeModel,
        max_tokens: maxTokens,
        temperature,
        stream: true,
        ...(systemPrompt ? { system: systemPrompt } : {}),
        messages: [{ role: "user", content: userPrompt }]
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new Error(
        errBody?.error?.message || `Anthropic stream failed (HTTP ${response.status})`
      );
    }

    if (!response.body || typeof response.body.getReader !== "function") {
      const data = await response.json().catch(() => ({}));
      const text = Array.isArray(data?.content)
        ? data.content.map(b => b?.text || "").join("").trim()
        : "";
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
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          const parsed = JSON.parse(payload);
          if (parsed?.type === "content_block_delta" && parsed?.delta?.text) {
            fullText += parsed.delta.text;
            if (onChunk) await onChunk(parsed.delta.text);
          }
        } catch {
          // Ignore non-JSON SSE frames
        }
      }
    }

    if (!fullText.trim()) {
      throw new Error("Anthropic stream completed with empty output");
    }

    return { text: fullText.trim(), provider: this.name, model: activeModel, fallback: false };
  }
};
