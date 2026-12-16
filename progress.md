# Phase 1 progress

## Milestone 1: provider adapters

- Venice and Nous Portal share a streaming protocol adapter behind a provider interface, with no bot or thread schema dependencies. Each local Worker probe emits normalized NDJSON events; the tool probe validates and executes only a fixed arithmetic function.
- [Venice chat API](https://docs.venice.ai/api-reference/endpoint/chat/completions) documents streaming and function calls at `https://api.venice.ai/api/v1`. Its [model catalog](https://api.venice.ai/api/v1/models) lists `z-ai-glm-5-3-flash` with function calling.
- [Nous Portal OpenAPI](https://portal.nousresearch.com/api/openapi) documents streaming at `https://inference-api.nousresearch.com/v1`; its chat schema omits the tool fields, but its [inference model catalog](https://inference-api.nousresearch.com/v1/models) lists `tools` and `tool_choice` for `z-ai/glm-5.3-flash`. Native tool calls still need a live probe.
- Reviewed the public [Grok Bot product site](https://grokbot.com), not xAI's Grok: bots have distinct jobs, work in parallel, hand off in a shared conversation, and surface approvals and memory suggestions. These are reference observations, not verified in-app interactions or a UI decision. No UI implementation; wait for Rick's UX feedback.
- Verified with Node 24: `npm run typecheck` exited 0, `npm test` reported 10 passed, and `npm run build` reported `Total Upload: 6.18 KiB / gzip: 2.38 KiB`. `npm run probe:live` skipped both providers without keys.

## Milestone 2: delegated Workflows

- On local Cloudflare Workflows, a parent starts a child with a stable ID and incorporates the child's result. The child's first calculation attempt fails after writing progress; its retry uses the same checkpoint. A SQLite-backed Durable Object persists events in sequence order and deduplicates repeated event writes.
- Verified with Node 24: `npm run typecheck` exited 0, `npm test` reported 11 passed, and `npm run build` reported `Total Upload: 11.31 KiB / gzip: 4.01 KiB`. The Workflow test starts local Wrangler with real local bindings, reads from the first attempt's cursor after reconnecting, and verifies the second attempt and both completions appear once, with the same checkpoint and total of 12. This verifies step retry and client reconnect locally, not recovery from a hosted outage.

## Milestone 3: runtime decision

- Keep Workers and Workflows with the small provider adapter and local event log for the spike. No hosting change. See the [runtime evaluation](spike/runtime/evaluation/README.md) for Deep Agents, Hermes, and reproduction commands.
- `npm run build:deep-agents` reported `Total Upload: 4426.29 KiB / gzip: 852.22 KiB`. Its local Worker returned HTTP 200 with both mock turns in a single checkpointed thread. A local startup profile sampled 116.8 ms of active CPU; hosted CPU and durable LangGraph checkpoints were not tested.

## Milestone 4: clean-checkout runtime verification

- Continued from `phase-1-runtime-spike` on `phase-1-continued`. Regenerated the runtime lockfile after the documented `npm ci` failed on the imported lockfile's Node type resolution. The change only affects transitive types; no runtime dependency declarations, provider behavior, or UI changed.
- Verified on Ubuntu, Node 24.22.3 and npm 10.8.3: `npm ci` reported `added 169 packages` and `found 0 vulnerabilities`; `npm run typecheck` exited 0; `npm test` reported `Test Files  2 passed (2)` and `Tests  11 passed (11)`; and `npm run build` dry-run reported `Total Upload: 11.31 KiB / gzip: 4.01 KiB`.
- `npm run probe:live` skipped both providers (no keys configured). The local tests exercise fixture SSE and real local Workflow bindings; they do not establish live provider or hosted Cloudflare behavior.

## Test locally

With Node.js 24 LTS, start from a fresh checkout:

```sh
git clone --branch phase-1-continued https://github.com/rickkdev/private-ai-mobile.git
cd private-ai-mobile
cd spike/runtime
npm ci
npm run typecheck
npm test
npm run build
npm run probe:live  # skips providers without keys
```

For an existing checkout, run `git fetch origin` and `git switch phase-1-continued` from the repository root, then start at `cd spike/runtime`.

For live verification, put `VENICE_API_KEY=...` and/or `NOUS_API_KEY=...` in the ignored `spike/runtime/.dev.vars` file. Never commit keys. From `spike/runtime`, run `npm run dev` in one terminal and `npm run probe:live` in another. This can make billed text-only calls to each enabled provider. Override a retired model with `VENICE_MODEL` or `NOUS_MODEL` in `.dev.vars`. To watch deltas directly:

```sh
curl -N -X POST http://127.0.0.1:8787/probe/venice/reply
curl -N -X POST http://127.0.0.1:8787/probe/nous/tool
```

To replay the delegation manually, keep `npm run dev` running and use a second terminal:

```sh
RUN=$(curl -fsS -X POST http://127.0.0.1:8787/delegation | node -p 'JSON.parse(require("node:fs").readFileSync(0)).runId')
curl -fsS "http://127.0.0.1:8787/delegation/${RUN}/events"
curl -fsS "http://127.0.0.1:8787/delegation/${RUN}/events?after=4"
```

Repeat the last request if the Workflow is still running. Once complete it returns sequences 5–7 only: the retry, child result, and parent result.

## iPhone validation still to do

There is no native Expo spike to build in this checkout yet. The Phase 1 follow-up is a minimal development build on macOS with Xcode and a physical iOS 26+ iPhone, using Apple's [SpeechAnalyzer and SpeechTranscriber](https://developer.apple.com/videos/play/wwdc2025/277/). A simulator or Linux run would not replace the device check.

1. On Rick's iPhone, record the model and iOS version. Check availability for `en-US` and `de-DE`; report an unsupported locale rather than switching to a cloud recognizer.
2. Grant microphone access. With a network connection, install the required Apple language assets for each supported locale and confirm the module reports them ready.
3. Enable Airplane Mode and verify that Wi-Fi is also off. Run dictation in each installed locale, then try mixed English/German, technical names, pauses, and background noise. Record correction effort and time from Stop to finalized text without storing test audio or transcript text in diagnostics.
4. Confirm that Stop leaves editable draft text and sends nothing. Then test Cancel, denied microphone access, and an audio interruption: microphone capture must stop, any prior draft must survive, and typing must still work. Review the module for any raw-audio upload, persistent recording, or cloud transcription fallback; none should exist.

## UX review before substantial UI

Both alternatives start with a persistent topic-bot list and a composer inside the selected bot's conversation. They borrow the role-based bots and visible handoffs from the public Grok Bot reference; these are proposals, not claims about Grok Bot's in-app screens.

| Alternative | What Rick would see |
| --- | --- |
| A — Inline handoffs (recommended) | Delegate from the conversation. One compact card updates in place and opens the child conversation on tap. A short result returns to the parent thread; the composer stays usable throughout. |
| B — Tasks panel | Delegate from the conversation. The thread shows a brief handoff and completion, while a dedicated Tasks panel holds parallel progress, artifacts, and follow-up instructions. |

Rick: Which handoff layout should lead the first prototype? Which Grok Bot screen or interaction should we match most closely? For dictation, should the first prototype default to the device language with a visible English/German switch, or prompt for the language before recording? Either way, dictation remains on-device and sending is explicit.

## Blockers

- Live Venice and Nous Portal streaming and tool execution require their respective API keys. Mock tests do not prove live behavior; Rick can run the live commands above locally without sharing keys.
- Cloudflare hosted verification requires account access and deployment approval. This spike is local-only.
- Native Expo SpeechAnalyzer validation requires macOS/Xcode, an iOS 26+ iPhone, and downloadable language assets. It remains outstanding. There is no audio upload, transcription backend, or cloud fallback.
