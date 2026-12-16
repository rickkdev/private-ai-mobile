import { createProvider, type ChatMessage, type ProviderEnv, type RunEvent } from "./providers";

const allowedOrigins = new Set(["http://localhost:8081", "http://127.0.0.1:8081"]);
const maxBodyBytes = 128 * 1024;

function parseMessages(value: unknown): ChatMessage[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 41) return;
  if (!value.every((entry, index) =>
    entry &&
    (entry.role === "user" || entry.role === "assistant" || (index === 0 && entry.role === "system")) &&
    typeof entry.content === "string" && entry.content.trim() && entry.content.length <= 4000
  ) || value.at(-1)?.role !== "user") return;
  return value.map(({ role, content }) => ({ role, content }));
}

async function* preview(signal: AbortSignal): AsyncGenerator<RunEvent> {
  for (const text of ["This is a local preview. ", "No text was sent to an AI provider. ", "Choose Venice or Nous when creating a bot to try a live reply."]) {
    await new Promise((resolve) => setTimeout(resolve, 550));
    if (signal.aborted) return;
    yield { type: "text.delta", text };
  }
}

export async function chat(
  request: Request,
  env: ProviderEnv,
  transport: typeof fetch = fetch,
): Promise<Response> {
  const origin = request.headers.get("Origin");
  const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
  if (origin) {
    if (!allowedOrigins.has(origin)) return new Response("Unrecognized local app origin", { status: 403 });
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") {
    return new Response("Expected JSON", { status: 415, headers });
  }
  const reader = request.body?.getReader();
  let payload;
  try {
    if (!reader) throw new Error();
    const decoder = new TextDecoder();
    let length = 0;
    let body = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel();
        return new Response("Chat request too large", { status: 413, headers });
      }
      body += decoder.decode(value, { stream: true });
    }
    payload = JSON.parse(body + decoder.decode());
  } catch {
    return new Response("Invalid chat request", { status: 400, headers });
  } finally {
    reader?.releaseLock();
  }
  const name = payload?.provider;
  const messages = parseMessages(payload?.messages);
  if (!messages || (name !== "preview" && name !== "venice" && name !== "nous")) {
    return new Response("Invalid chat request", { status: 400, headers });
  }
  const provider = name === "preview" ? undefined : createProvider(name, env, transport);
  if (name !== "preview" && !provider) return new Response("Provider key not configured on the Worker", { status: 503, headers });

  const input = messages;
  const abort = new AbortController();
  const signal = AbortSignal.any([request.signal, abort.signal, AbortSignal.timeout(45000)]);
  async function* stream(): AsyncGenerator<RunEvent> {
    try {
      let received = false;
      for await (const event of provider ? provider.stream(input, false, signal) : preview(signal)) {
        if (event.type !== "text.delta") continue;
        yield event;
        received = true;
      }
      if (!received || signal.aborted) throw new Error();
      yield { type: "run.completed" };
    } catch {
      if (!abort.signal.aborted) yield { type: "run.failed", message: "The reply did not finish. Try sending again." };
    }
  }
  const events = stream();
  const encoder = new TextEncoder();
  headers.set("Content-Type", "application/x-ndjson");
  return new Response(new ReadableStream({
    async pull(controller) {
      const event = await events.next();
      if (event.done) controller.close();
      else controller.enqueue(encoder.encode(JSON.stringify(event.value) + "\n"));
    },
    async cancel() {
      abort.abort();
      await events.return(undefined);
    },
  }), { headers });
}
