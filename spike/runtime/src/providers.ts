export type RunEvent =
  | { type: "text.delta"; text: string }
  | { type: "tool.call"; id: string; name: string; arguments: string }
  | { type: "tool.result"; id: string; result: number }
  | { type: "run.completed" }
  | { type: "run.failed"; message: string };

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export interface Provider {
  stream(prompt: string | ChatMessage[], tool: boolean, signal: AbortSignal): AsyncIterable<RunEvent>;
}

export const providers = {
  venice: {
    base: "https://api.venice.ai/api/v1",
    model: "z-ai-glm-5-3-flash",
    key: "VENICE_API_KEY",
    modelOverride: "VENICE_MODEL",
  },
  nous: {
    base: "https://inference-api.nousresearch.com/v1",
    model: "z-ai/glm-5.3-flash",
    key: "NOUS_API_KEY",
    modelOverride: "NOUS_MODEL",
  },
} as const;

export type ProviderName = keyof typeof providers;
export type ProviderEnv = Partial<Record<
  (typeof providers)[ProviderName]["key" | "modelOverride"], string
>>;

const toolDefinition = {
  type: "function",
  function: {
    name: "add",
    description: "Add two numbers.",
    parameters: {
      type: "object",
      properties: { a: { type: "number" }, b: { type: "number" } },
      required: ["a", "b"],
      additionalProperties: false,
    },
  },
};

async function* sseData(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let data: string[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, newline).replace(/\r$/, "");
        pending = pending.slice(newline + 1);
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        if (line === "" && data.length) {
          yield data.join("\n");
          data = [];
        }
      }
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

type CompletionChunk = {
  error?: unknown;
  choices?: Array<{
    finish_reason?: string | null;
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
};

export function createProvider(
  name: ProviderName,
  env: ProviderEnv,
  transport: typeof fetch = fetch,
): Provider | undefined {
  const config = providers[name];
  const key = env[config.key];
  if (!key) return;
  return {
    async *stream(prompt, tool, signal) {
      const response = await transport(`${config.base}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          model: env[config.modelOverride] ?? config.model,
          messages: typeof prompt === "string" ? [{ role: "user", content: prompt }] : prompt,
          stream: true,
          max_tokens: 512,
          ...(tool ? { tools: [toolDefinition], tool_choice: "auto" } : {}),
        }),
      });
      if (!response.ok || !response.body) {
        throw new Error(`${name} completion HTTP ${response.status}`);
      }
      const calls = new Map<number, { id: string; name: string; arguments: string }>();
      let finished = false;
      for await (const data of sseData(response.body)) {
        if (data === "[DONE]") break;
        const chunk: CompletionChunk = JSON.parse(data);
        if (chunk.error) throw new Error(`${name} returned a streaming error`);
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason === "stop" || choice.finish_reason === "tool_calls" ||
          (!tool && choice.finish_reason === "length")) finished = true;
        if (choice.delta?.content) yield { type: "text.delta", text: choice.delta.content };
        for (const part of choice.delta?.tool_calls ?? []) {
          const call = calls.get(part.index) ?? { id: "", name: "", arguments: "" };
          if (part.id) call.id = part.id;
          call.name += part.function?.name ?? "";
          call.arguments += part.function?.arguments ?? "";
          calls.set(part.index, call);
        }
      }
      if (!finished) throw new Error(`${name} did not finish the completion`);
      for (const [, call] of [...calls].sort(([a], [b]) => a - b)) {
        if (!call.id || !call.name) throw new Error("Incomplete tool call");
        yield { type: "tool.call", ...call };
      }
    },
  };
}
