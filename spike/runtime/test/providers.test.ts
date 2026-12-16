import { describe, expect, it, vi } from "vitest";
import { providerProbe } from "../src/probe";
import { providers, type ProviderName } from "../src/providers";

function sse(...frames: unknown[]) {
  const bytes = new TextEncoder().encode(frames.map((frame) =>
    `data: ${typeof frame === "string" ? frame : JSON.stringify(frame)}\r\n\r\n`,
  ).join(""));
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream" } });
}

function frame(delta: object, finish_reason: string | null = null) {
  return { choices: [{ delta, finish_reason }] };
}

async function events(response: Response) {
  expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
  return (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
}

describe.each(Object.keys(providers) as ProviderName[])("%s adapter", (name) => {
  const config = providers[name];
  const env = { [config.key]: "fixture-key" };
  const signal = new AbortController().signal;

  it("emits normalized deltas before completion", async () => {
    const transport = vi.fn(async () => sse(frame({ content: "🌙 " }), frame({ content: "Moon" }),
      frame({}, "stop"), { choices: [] }, "[DONE]"));
    const response = providerProbe(name, "reply", env, signal, transport);
    expect(await events(response)).toEqual([
      { type: "text.delta", text: "🌙 " },
      { type: "text.delta", text: "Moon" },
      { type: "run.completed" },
    ]);
    expect(transport).toHaveBeenCalledWith(`${config.base}/chat/completions`, expect.objectContaining({
      headers: { Authorization: "Bearer fixture-key", "Content-Type": "application/json" },
      body: expect.stringContaining(`"model":"${config.model}"`),
    }));
  });

  it("assembles fragmented calls and runs the allowlisted tool", async () => {
    const transport = vi.fn(async (_url, init) => {
      expect(JSON.parse(init.body)).toMatchObject({
        stream: true, tools: [{ function: { name: "add" } }],
      });
      return sse(
        frame({ tool_calls: [{ index: 0, id: "call-1", function: { name: "add", arguments: '{"a":7,' } }] }),
        frame({ tool_calls: [{ index: 0, function: { arguments: '"b":5}' } }] }),
        frame({}, "tool_calls"), "[DONE]",
      );
    });
    expect(await events(providerProbe(name, "tool", env, signal, transport))).toEqual([
      { type: "tool.call", id: "call-1", name: "add", arguments: '{"a":7,"b":5}' },
      { type: "tool.result", id: "call-1", result: 12 },
      { type: "run.completed" },
    ]);
  });

  it("does not call upstream without a key", () => {
    const transport = vi.fn();
    expect(providerProbe(name, "reply", {}, signal, transport).status).toBe(503);
    expect(transport).not.toHaveBeenCalled();
  });

  it("delivers the first delta while the upstream remains open", async () => {
    const upstream = new TransformStream<Uint8Array>();
    const writer = upstream.writable.getWriter();
    const encode = (data: object) => new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`);
    const response = providerProbe(name, "reply", env, signal,
      async () => new Response(upstream.readable));
    const reader = response.body!.getReader();
    const first = reader.read();
    await writer.write(encode(frame({ content: "first" })));
    expect(JSON.parse(new TextDecoder().decode((await first).value))).toEqual({
      type: "text.delta", text: "first",
    });
    await writer.write(encode(frame({}, "stop")));
    await writer.close();
    expect(JSON.parse(new TextDecoder().decode((await reader.read()).value))).toEqual({
      type: "run.completed",
    });
  });

  it("does not mark a truncated stream or a missing tool as completed", async () => {
    for (const [mode, frames] of [
      ["reply", [frame({ content: "Partial" })]],
      ["tool", [frame({ content: "Twelve" }), frame({}, "stop"), "[DONE]"]],
    ] as const) {
      const output = await events(providerProbe(name, mode, env, signal, async () => sse(...frames)));
      expect(output.at(-1)).toMatchObject({ type: "run.failed" });
    }
  });
});
