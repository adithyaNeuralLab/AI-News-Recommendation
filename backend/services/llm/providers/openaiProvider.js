/**
 * OpenAI-compatible Chat Completions provider (works with OpenAI, Groq, Together,
 * Fireworks, LiteLLM, LM Studio, vLLM, etc.). Supports non-streaming and SSE streaming.
 */
export const openaiProvider = {
  name: "openai",
  defaultModel: "gpt-4o-mini",
  defaultBaseUrl: "https://api.openai.com/v1",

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
    const root = (baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const endpoint = /\/chat\/completions$/i.test(root) ? root : `${root}/chat/completions`;
    const activeModel = model || this.defaultModel;

    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json"
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: activeModel,
        temperature,
        max_tokens: maxTokens,
        stream: false,
        messages: [
          ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
          { role: "user", content: userPrompt }
        ]
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        data?.error?.message || `OpenAI-compatible request failed (HTTP ${response.status})`
      );
    }

    const text = String(data?.choices?.[0]?.message?.content || "").trim();
    if (!text) {
      throw new Error("OpenAI-compatible provider returned an empty response");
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
    const root = (baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const endpoint = /\/chat\/completions$/i.test(root) ? root : `${root}/chat/completions`;
    const activeModel = model || this.defaultModel;

    const headers = {
      "Content-Type": "application/json",
      Accept: "text/event-stream, application/json"
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: activeModel,
        temperature,
        max_tokens: maxTokens,
        stream: true,
        messages: [
          ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
          { role: "user", content: userPrompt }
        ]
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new Error(
        errBody?.error?.message || `OpenAI-compatible stream failed (HTTP ${response.status})`
      );
    }

    if (!response.body || typeof response.body.getReader !== "function") {
      const data = await response.json().catch(() => ({}));
      const text = String(data?.choices?.[0]?.message?.content || "").trim();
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
        if (!payload || payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed?.choices?.[0]?.delta?.content || "";
          if (delta) {
            fullText += delta;
            if (onChunk) await onChunk(delta);
          }
        } catch {
          // Ignore non-JSON SSE comments
        }
      }
    }

    if (!fullText.trim()) {
      throw new Error("OpenAI-compatible stream completed with empty output");
    }

    return { text: fullText.trim(), provider: this.name, model: activeModel, fallback: false };
  }
};
