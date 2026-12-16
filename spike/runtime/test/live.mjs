import assert from "node:assert/strict";

const origin = process.env.SPIKE_ORIGIN ?? "http://127.0.0.1:8787";
if (!["127.0.0.1", "localhost"].includes(new URL(origin).hostname)) {
  throw new Error("Only a loopback Wrangler origin is supported");
}
for (const [provider, key] of [["venice", "VENICE_API_KEY"], ["nous", "NOUS_API_KEY"]]) {
  if (!process.env[key]) {
    console.log(`SKIP ${provider} (set ${key} in .dev.vars to opt in)`);
    continue;
  }
  for (const mode of ["reply", "tool"]) {
    try {
      const response = await fetch(`${origin}/probe/${provider}/${mode}`, {
        method: "POST",
        signal: AbortSignal.timeout(50000),
      });
      assert.ok(response.ok, `Worker HTTP ${response.status}`);
      const events = (await response.text()).trim().split("\n").map(JSON.parse);
      assert.equal(events.at(-1)?.type, "run.completed", "Probe did not complete");
      if (mode === "reply") assert.ok(events.some((event) => event.type === "text.delta"));
      else {
        const call = events.find((event) => event.type === "tool.call");
        assert.ok(call);
        assert.ok(events.some((event) =>
          event.type === "tool.result" && event.id === call.id && event.result === 12));
      }
      console.log(`PASS ${provider} ${mode} (${events.length} events)`);
    } catch (error) {
      console.error(`FAIL ${provider} ${mode}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
