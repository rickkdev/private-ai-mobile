import { createProvider, type Provider, type ProviderEnv, type ProviderName, type RunEvent } from "./providers";

export function providerProbe(
  name: ProviderName,
  mode: string,
  env: ProviderEnv,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
): Response {
  if (mode !== "reply" && mode !== "tool") return new Response("Unknown probe", { status: 404 });
  const provider = createProvider(name, env, transport);
  if (!provider) return new Response("Provider key not configured", { status: 503 });
  const tool = mode === "tool";
  const prompt = tool
    ? "Use the add tool with a=7 and b=5. Call the tool exactly once; do not calculate it yourself."
    : "Reply with a short sentence about the Moon.";
  const abort = new AbortController();
  async function* run(provider: Provider): AsyncGenerator<RunEvent> {
    let observed = false;
    try {
      for await (const event of provider.stream(
        prompt, tool, AbortSignal.any([signal, abort.signal, AbortSignal.timeout(45000)]),
      )) {
        yield event;
        if (event.type === "text.delta" && !tool) observed = true;
        if (event.type !== "tool.call") continue;
        if (!tool || observed || event.name !== "add") throw new Error("Unexpected tool call");
        const args = JSON.parse(event.arguments);
        if (args?.a !== 7 || args?.b !== 5) throw new Error("Unexpected tool arguments");
        yield { type: "tool.result", id: event.id, result: args.a + args.b };
        observed = true;
      }
      if (!observed) throw new Error("Expected probe output not observed");
      yield { type: "run.completed" };
    } catch {
      yield { type: "run.failed", message: `${name} ${mode} probe failed` };
    }
  }

  const events = run(provider);
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    async pull(controller) {
      const next = await events.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(JSON.stringify(next.value) + "\n"));
    },
    async cancel() {
      abort.abort();
      await events.return(undefined);
    },
  }), { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
