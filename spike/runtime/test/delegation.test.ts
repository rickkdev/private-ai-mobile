import { expect, it, vi } from "vitest";
import { unstable_startWorker } from "wrangler";

it("reconnects to ordered events as a delegated Workflow retries and returns its checkpointed result", async () => {
  const worker = await unstable_startWorker({
    config: "./wrangler.json",
    dev: {
      remote: false, persist: false, inspector: false, watch: false, logLevel: "error",
      server: { hostname: "127.0.0.1", port: 0 },
    },
  });
  try {
    const origin = await worker.url;
    const started = await fetch(new URL("/delegation", origin), { method: "POST" });
    expect(started.status).toBe(202);
    const { runId } = await started.json();
    const eventUrl = new URL(`/delegation/${runId}/events`, origin);

    async function readAfter(after: number) {
      eventUrl.searchParams.set("after", String(after));
      const response = await fetch(eventUrl);
      expect(response.status).toBe(200);
      return response.json();
    }

    const first = await vi.waitFor(async () => {
      const result = await readAfter(0);
      expect(result.events[3]).toMatchObject({ type: "child.attempt", attempt: 1 });
      return result;
    }, { timeout: 12000, interval: 100 });
    const checkpoint = first.events[2].checkpoint;
    expect(checkpoint).toBeTruthy();
    const cursor = first.events[3].sequence;
    const resumed = await vi.waitFor(async () => {
      const result = await readAfter(cursor);
      expect(result.events.at(-1)).toMatchObject({ type: "run.completed" });
      return result;
    }, { timeout: 12000, interval: 100 });
    expect(resumed).toEqual({
      events: [
        { sequence: 5, type: "child.attempt", attempt: 2, checkpoint },
        { sequence: 6, type: "child.completed", result: { total: 12, checkpoint } },
        { sequence: 7, type: "run.completed", result: { total: 12, checkpoint } },
      ],
      nextAfter: 7,
    });
    expect(await readAfter(0)).toEqual({
      events: [
        { sequence: 1, type: "run.started" },
        { sequence: 2, type: "child.delegated", childId: `${runId}-child` },
        { sequence: 3, type: "child.checkpoint", checkpoint },
        { sequence: 4, type: "child.attempt", attempt: 1, checkpoint },
        ...resumed.events,
      ],
      nextAfter: 7,
    });
    expect(await readAfter(7)).toEqual({ events: [], nextAfter: 7 });
  } finally {
    await worker.dispose();
  }
}, 30000);
