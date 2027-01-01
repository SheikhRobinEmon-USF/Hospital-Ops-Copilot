"use client";

import { useHealth } from "./queries";

export const REPO_URL = "https://github.com/SheikhRobinEmon-USF/Hospital-Ops-Copilot";
export const RUN_LOCALLY_URL = `${REPO_URL}#run-locally`;

/**
 * Which engine answers copilot questions:
 *
 * - "ai": a local language model through Ollama.
 * - "demo": the public demo; the server is configured for the offline analyst on purpose.
 * - "offline": running locally, but Ollama is not reachable.
 */
export type CopilotMode = "ai" | "demo" | "offline" | "unknown";

export function useCopilotMode(): { mode: CopilotMode; model: string | null } {
  const { data } = useHealth();
  if (!data) return { mode: "unknown", model: null };
  if (data.ollama_available) return { mode: "ai", model: data.chat_model };
  if (data.llm_backend === "offline") return { mode: "demo", model: null };
  return { mode: "offline", model: null };
}

/** Tooltip text explaining who is answering. */
export const MODE_COPY: Record<CopilotMode, string> = {
  ai: "A local language model (Ollama) writes the answers. It gets every figure from the analytics tools, and each number is checked against their output.",
  demo: "The public demo runs in your browser. A rule-based analyst routes each question to the analytics tools and fills in a fixed template. No language model is involved.",
  offline: "Ollama is not reachable, so the rule-based analyst is answering: same tools and figures, templated wording. Start Ollama and reload to use the model.",
  unknown: "Checking which engine is available.",
};
