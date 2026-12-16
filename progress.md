# Phase 2 progress

## Milestone 1: topic bots and conversation

- Revisited the public [Grok Bot reference](https://grokbot.com/): distinct bots have recurring roles and work can be handed off. This is a public product-site review, not a walkthrough of Rick's intended in-app screens. The two interaction alternatives were presented in Phase 1 (see below). Phase 2 uses the supplied defaults: persistent topic bots, a conversation-first layout, and inline task cards when delegation is added in Phase 3. No task cards or delegation controls are included in Phase 2.
- The Expo workspace creates bots with a name, optional instructions, and a provider. Each bot has a message history and an independent draft stored in SQLite on native and local storage on web. Replies arrive incrementally. Stop retains partial text, and an interrupted reply is not silently marked complete or automatically resent after reopening.
- The local-only Worker accepts a bounded recent conversation and streams NDJSON using the Phase 1 Venice or Nous Portal adapter. Keys stay on the Worker. Local preview uses a deterministic stream without calling a provider. The default native preview can run entirely offline; the browser preview exercises the real local Worker connection.

## Milestone 2: iPhone dictation

- Added an iOS 26+ Expo module that uses Apple SpeechAnalyzer and SpeechTranscriber with microphone buffers held in memory. The app has no audio-file recording, upload or cloud transcription fallback. Apple may need to download language assets before first use.
- The composer defaults to the device locale, with **EN** (`en-US`) and **DE** (`de-DE`) overrides. The UI shows setup/download progress, recording time and live text. **Stop dictation** finalizes into the editable draft; **Cancel dictation**, an interruption or a failure leaves the prior text alone. Only **Send** submits text. Unsupported devices retain the text composer.

## Phase 2 verification and blockers

| Check | Evidence |
| --- | --- |
| Expo TypeScript and JS tests (Node 24.22.3) | `npm run typecheck` exited 0; `npm test`: 8 passed, 0 failed. Tests cover draft/partial recovery, stream stop and framing, locale selection, stale dictation events, and appending finalized text. |
| Expo web export | `npm run build:web`: `Exported: dist` (397 KB JS bundle). |
| Worker regression tests and dry run | `npm run typecheck` exited 0; `npm test`: 3 files, 14 tests passed; `npm run build`: `Total Upload: 15.50 KiB / gzip: 5.01 KiB`. |
| Native module discovery | `npx expo-modules-autolinking resolve --platform apple` found the `PrivateAIDictation` pod and `PrivateAIDictationModule` class. This does not compile Swift or prove dictation works on-device. |
| Browser smoke test | Created two bots, completed one streamed reply, stopped a second with partial text visible, reloaded, and reopened the conversation with both replies and its unsent draft intact. The browser correctly indicated dictation was unavailable. |

- A 50-second browser smoke-test recording was captured with chapters for bot creation, streaming and stopping, draft recovery, and the bot list. It does not show native dictation.
- Native Swift compilation, microphone/asset behavior, keyboard/scroll, and offline dictation are **not verified** on this Linux machine. Use an iOS 26+ physical iPhone and Xcode 26+ to run the checks below. No device speech accuracy or latency numbers have been measured.
- `npm run probe:live` skipped both providers because no keys were configured. Better evidence for live traffic requires Rick's local keys and an opted-in, potentially billed call. No hosted services or data were used.
- The Expo dependency install reported 19 advisories (16 moderate, 3 high). No forced dependency upgrades were applied; review the audit before distribution. This is a local prototype, not a production release.

## Phase 2: test locally

Use Node.js 24 LTS. From the repository root, on the Phase 2 branch:

```sh
(cd spike/runtime && npm ci && npm run typecheck && npm test && npm run build)
(cd mobile && npm ci && npm run typecheck && npm test && npm run build:web)
```

**Browser, no keys required**

1. In one terminal: `cd spike/runtime && npm run dev`. Keep the Worker bound to loopback on port 8787. In a second terminal: `cd mobile && npm run web`. Open `http://localhost:8081`; the Worker only permits these loopback development origins.
2. Choose **New bot**, name it **Weekend planner**, optionally add instructions, and leave **Local preview** selected. Create the bot. Send a message and watch the reply appear in pieces.
3. Send another message and tap **Stop reply** before completion. Type a third message without sending; reload, reopen the bot, and check the completed reply, stopped reply, and unsent draft. Create a second bot and check that its history and draft are separate.
4. To opt into live calls, put `VENICE_API_KEY` and/or `NOUS_API_KEY` in the ignored `spike/runtime/.dev.vars` file (do not commit it), restart Wrangler, and create a bot selecting the matching provider. Send a test message and a follow-up. Reviewed text, recent turns, and bot instructions are shared with the chosen provider. Leave the Worker on loopback; do not expose it on the LAN or deploy it as-is.

**Physical iPhone, no keys or local Worker required**

1. On a Mac with Xcode 26+ and a connected, trusted iOS 26+ iPhone, run `cd mobile && npm ci` if not installed, then `npx expo run:ios --device --configuration Release`. Select the iPhone. If signing is not configured, open the generated `mobile/ios/*.xcworkspace` in Xcode and select your development team for the app target, then repeat. The Release configuration embeds JS so a Metro connection is not required during the airplane-mode test. Do not use Expo Go for this native module.
2. Create a **Local preview** bot. With the keyboard shown, check that the composer and Send remain reachable. Send enough messages to scroll, then confirm new deltas follow only while near the bottom. Start a reply and stop it, leave a typed draft, force-quit and reopen, then verify history, partial text, and draft recovery. Try scrolling while the keyboard is open.
3. Type a prefix into the draft. With internet available, tap **Mic**, grant microphone access, and observe the device locale. Check **EN** and **DE** separately; wait for any language-asset download, speak, tap **Stop dictation**, and verify live text becomes an editable addition to the draft without sending. Repeat after switching off cellular and Wi-Fi in Airplane Mode. Try English, German, mixed speech, technical names, pauses and background noise. Note the model/iOS version, supported locales, correction effort, and time from Stop to finalized text; do not log test audio or transcripts.
4. Try **Cancel dictation**, microphone permission denied in Settings, an incoming call, and a Bluetooth/input change. Verify the mic stops on failure/interruption; prior typed and finalized text remains; you can retry or keep typing. Edit the draft, then tap **Send** explicitly. Configure an unsupported device locale if possible and verify the explanation and EN/DE overrides without any cloud fallback.

For live provider testing on macOS with an **iOS simulator**, start the loopback Worker, run `cd mobile && npx expo run:ios`, then choose Venice or Nous. Loopback on a physical iPhone points to the phone, so that local live-provider test uses web or simulator, not the physical-device setup above.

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
