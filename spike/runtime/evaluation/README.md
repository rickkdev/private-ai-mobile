# Phase 1 runtime evaluation

**Decision:** Keep the TypeScript Worker and Cloudflare Workflows for orchestration, using direct Venice and Nous Portal adapters. Keep ordered run events in the spike’s SQLite-backed Durable Object; this is not a decision to replace the proposed Supabase product database. No hosting change or deployment. Keep Deep Agents and Hermes out of the runtime for now.

## Deep Agents TypeScript on Workers

- The isolated Worker imports `deepagents/browser` from Deep Agents 1.17.3. Wrangler 4.173.1 bundled it without Node compatibility flags: **4,426.29 KiB uncompressed / 852.22 KiB gzip**, compared with **11.31 KiB / 4.01 KiB** for the baseline Worker.
- Local `workerd` returned HTTP 200 for two mock turns in the same LangGraph thread: `{"messages":["First turn","Mock reply","Second turn","Mock reply"]}`. This checks construction, invocation, and in-process checkpoint reuse. It does not exercise a model provider, subagents, filesystem tools, or checkpoints across restarts. [LangGraph documents](https://docs.langchain.com/oss/javascript/langgraph/persistence) that `MemorySaver` is process-local. A durable checkpointer would need separate verification against the chosen storage and Workflows replay semantics.
- One Wrangler local startup profile sampled **116.8 ms active CPU** for the Deep Agents bundle versus **8.7 ms** for the baseline. That is indicative only, not production cold-start or request/Workflow CPU evidence. Both bundles are below the current [uncompressed Worker size limit](https://developers.cloudflare.com/workers/platform/limits/#worker-size). Recheck startup and per-invocation CPU on the actual plan before adopting the library.
- The local Worker/Workflow spike already covers delegation and replay without a second orchestration framework. Revisit Deep Agents if its context and delegation features replace meaningful product code. A separately hosted Node worker is an option if native libraries or a durable LangGraph backend require it, but adds another service, queue/auth boundary, scaling, and monitoring costs.

## Hermes Agent if Nous becomes primary

| Option | What it buys | Trade-off |
| --- | --- | --- |
| Direct [Nous Portal inference](https://portal.nousresearch.com/api/openapi) | Same app-controlled runs, tools, and persistence contract as Venice | Does not include Hermes Agent memory or task orchestration |
| Self-host [Hermes Agent](https://github.com/NousResearch/hermes-agent) behind its [API server](https://hermesagent.com/docs/user-guide/features/api-server) | Python agent harness behind bearer-authenticated HTTP; Chat Completions / Responses streaming and Runs events | Separate compute, credentials, storage, tenancy, and operations; would need an adapter for event replay and a decision about which system owns each thread and run |
| [Hermes Cloud](https://hermesagent.com/cloud) | Nous manages the hosted agent, storage, tools, and scheduling | Adds a provider-side execution and data boundary; verify programmatic access, isolation, retention/export, event mapping, and actual compute/storage/tool costs before relying on it |

Hermes options are a documentation review, not a deployment or API test. If we evaluate either, keep the iOS audio boundary unchanged: raw microphone audio stays on the device; no cloud transcription or audio tools as fallback.

## Reproduce locally

From `spike/runtime` after `npm ci`:

```sh
npm run build:deep-agents
(cd evaluation && ../node_modules/.bin/wrangler check startup --outfile .wrangler/startup.cpuprofile)
npm run dev:deep-agents
```

In a second terminal, run `curl -fsS http://127.0.0.1:8788/`. Expect HTTP 200 and the four messages above. Stop Wrangler with Ctrl+C. No accounts, model keys, or hosting changes are needed.
