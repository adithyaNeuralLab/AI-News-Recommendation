/**
 * 'none' provider: signals that no external LLM is configured so callers
 * cleanly fall back to deterministic local extractive/RAG logic.
 */
export const noneProvider = {
  name: "none",
  defaultModel: "extractive-local",
  defaultBaseUrl: "",

  async generate() {
    return { text: "", fallback: true, provider: "none", model: "extractive-local" };
  },

  async stream() {
    return { text: "", fallback: true, provider: "none", model: "extractive-local" };
  }
};
