import { expect, it, vi } from "vitest";
import { chat } from "../src/chat";

const messages = [
  { role: "system", content: "Plan trips." },
  { role: "user", content: "Plan a weekend." },
  { role: "assistant", content: "Berlin is an option." },
  { role: "user", content: "What about trains?" },
];

function request(provider = "venice", origin?: string) {
  return new Request("http://localhost:8787/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(origin && { Origin: origin }) },
    body: JSON.stringify({ provider, messages }),
  });
}

it.each(["stop", "length"])("sends context and streams a complete reply on finish_reason=%s", async (finishReason) => {
  const transport = vi.fn(async (_url, init) => {
    expect(JSON.parse(init.body)).toMatchObject({ messages, stream: true });
    expect(JSON.parse(init.body)).not.toHaveProperty("tools");
    return new Response([
      'data: {"choices":[{"delta":{"content":"Take the train"}}]}',
      `data: ${JSON.stringify({ choices: [{ finish_reason: finishReason }] })}`,
      "data: [DONE]",
    ].join("\n\n") + "\n\n");
  });
  const response = await chat(request("venice", "http://localhost:8081"), { VENICE_API_KEY: "fixture" }, transport);
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:8081");
  expect((await response.text()).trim().split("\n").map((line) => JSON.parse(line))).toEqual([
    { type: "text.delta", text: "Take the train" }, { type: "run.completed" },
  ]);
  expect(transport.mock.calls[0]?.[0]).toBe("https://api.venice.ai/api/v1/chat/completions");
});

it("blocks foreign origins and refuses live chat without a configured key", async () => {
  const transport = vi.fn();
  expect((await chat(request("venice", "https://example.com"), {}, transport)).status).toBe(403);
  expect((await chat(request(), {}, transport)).status).toBe(503);
  expect(transport).not.toHaveBeenCalled();
  const origin = "http://127.0.0.1:8081";
  const preflight = await chat(new Request("http://127.0.0.1:8787/chat", {
    method: "OPTIONS", headers: { Origin: origin },
  }), {});
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(origin);
});

it("preview yields text without calling a provider and supports cancelling the stream", async () => {
  const transport = vi.fn();
  const response = await chat(request("preview"), {}, transport);
  const reader = response.body!.getReader();
  const first = await reader.read();
  expect(new TextDecoder().decode(first.value)).toContain("local preview");
  await reader.cancel();
  expect((await reader.read()).done).toBe(true);
  expect(transport).not.toHaveBeenCalled();
});
