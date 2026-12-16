# Private AI native app plan

Build an iOS app that demonstrates Rick's product and engineering judgment to Venice and Nous Research, with the goal of joining or being acquired by either company.

Start with cloud models, persistent topic bots, long conversations, delegated tasks, and scheduled work. Keep the architecture open to on-device inference later.

Status: phase 1 runtime validation in progress (see [progress.md](progress.md)). Grok Bot is the main UX reference. Rick's upcoming feedback will guide improvements beyond that reference.

## Product direction

- Make returning to a topic bot as natural as returning to a conversation.
- Let users delegate work within a thread and continue talking while that work runs.
- Preserve useful context across long conversations without claiming perfect memory.
- Keep background work running when the app closes.
- Demonstrate the same core experience with Venice and Nous Portal.
- Target an initial testing group of 20–50 people.

## UX reference and feedback

Use Grok Bot as the primary reference for the conversation and bot experience. Devin is a secondary reference for visible task progress.

The flows below are proposals based on this conversation. They are not claims about Grok Bot's current behavior. Inspect Rick's intended reference before copying specific interactions.

| Area | Initial proposal | Rick's feedback |
| --- | --- | --- |
| Bot list | Show persistent topic bots with recent activity | Pending |
| Conversation | Keep the composer accessible and long threads readable | Pending |
| Dictation | Tap the microphone, see live text, stop, edit, and send | Pending |
| Delegation | Show a compact task card inside the parent thread | Pending |
| Child conversation | Open a task to inspect progress or give more instructions | Pending |
| Results | Return a concise result with links to sources and artifacts | Pending |
| Memory | Let users inspect and correct the bot's remembered brief | Pending |
| Scheduled work | Show schedules, next execution, and previous results | Pending |

Before building substantial UI, present two focused interaction alternatives for Rick to review. Keep Grok Bot as the shared reference while recording which details we retain, change, or remove.

## Core objects

| Object | Purpose |
| --- | --- |
| Bot | Persistent identity, purpose, instructions, memory, and allowed tools |
| Thread | Conversation with a bot |
| Run | A unit of work with queued, running, completed, failed, or cancelled status |
| Delegated task | Child run with its own brief, context, and optional conversation |
| Artifact | Durable output such as a report or comparison |
| Schedule | Task instructions, bot, timezone, recurrence, and next execution |

Creating a one-off task should not automatically create a permanent bot. Let users save a specialist as a reusable bot when useful.

## Proposed stack

| Component | Choice | Responsibility |
| --- | --- | --- |
| Mobile app | React Native and Expo development builds | iOS UI, drafts, cached history, notifications |
| Client database | SQLite | Local cache and pending sends |
| API | TypeScript on Cloudflare Workers | Authentication checks, commands, history, and events |
| Background execution | Cloudflare Workflows | Durable runs, retries, and delegated tasks |
| Database and authentication | Supabase | Postgres, user accounts, and access controls |
| File storage | Supabase Storage | Attachments and artifacts |
| Scheduling | Cloudflare Cron Trigger | Find due schedules and start Workflows |
| Model integrations | Venice and Nous Portal adapters | Provider requests, streaming, capabilities, and usage |
| Agent library | Evaluate Deep Agents TypeScript | Delegation and context management |
| Speech to text | Apple SpeechAnalyzer with SpeechTranscriber | On-device dictation through a native Expo module |

Deep Agents is a candidate, not a confirmed Cloudflare dependency. Prove runtime compatibility, bundle size, persistence integration, and CPU requirements before committing to it. Do not stack multiple agent frameworks by default.

If the library does not fit, compare a small Workflow-based agent loop with a separately hosted Node worker. Record the cost and maintenance tradeoff before changing the stack.

## Client and backend split

- The client renders bots, paginated threads, task cards, memory, and schedules.
- The backend assembles context, calls models, executes tools, and manages run state.
- Closing the app disconnects the viewer without cancelling its runs.
- Persist ordered events so reconnecting clients can fetch events after their last received sequence number.
- Deduplicate submitted commands and scheduled occurrences to prevent duplicate tasks.
- Apply authorization to every bot, thread, run, artifact, and schedule.
- Serialize parent-thread updates when child tasks finish concurrently.
- Bound task duration, tool steps, delegation depth, concurrency, and spending.

## Long-thread context

- Preserve the original transcript independently of summaries.
- Assemble requests using bot instructions, an editable brief, recent complete turns, and relevant older messages.
- Record goals, decisions, constraints, and unresolved questions in the brief, with links to source messages.
- Compact older context against the selected model's token budget. Reserve room for responses and tool results.
- Keep tool calls and their results together when selecting context.
- Give child tasks a frozen brief and selected sources rather than the whole parent transcript.
- Return child summaries and artifact references to the parent. Keep detailed child history separately.
- Retrieve original messages when a summary is insufficient. Treat summaries as fallible.

## Voice to text

Use on-device dictation into the composer. Raw microphone audio must stay on the phone. Cloud transcription is not an automatic fallback.

Recommended path: Apple's SpeechAnalyzer with SpeechTranscriber, connected through a native Expo module. Apple documents on-device transcription in iOS 26 and later, subject to supported hardware, languages, and downloaded model assets. Validate availability at runtime.

- Tap the microphone to start. Show recording status, elapsed time, and live transcript.
- Stop recording, finalize the transcript, and leave the text editable. Send only when the user chooses Send.
- Preserve existing typed text and finalized dictation when recording fails. Provide cancel and retry actions.
- Process microphone audio on-device through the native module. Do not upload audio to our backend or a transcription provider.
- Download required Apple language assets with clear progress before first use. Verify offline dictation after setup.
- If on-device transcription is unavailable, explain the limitation and keep typing available. Evaluate a bundled local recognizer later if broader coverage is necessary.
- Send only the reviewed text to the selected chat provider. The existing backend and provider privacy boundaries still apply to that text.
- Avoid persistent raw-audio storage by default. Keep audio and transcripts out of diagnostic logs.
- Stop capture on cancellation or interruption and handle calls, Bluetooth changes, and microphone permission denial.

On-device speech recognition is independent of the deferred local chat-model feature. It has no per-minute cloud transcription charge, but requires native integration and device testing.

Test Rick's English, German, mixed-language speech, technical names, pauses, and background noise on a real iPhone. Check supported locales rather than assuming automatic language switching. Record correction effort and finalization delay. No accuracy or latency benchmark has been run.

## Scheduled jobs

1. Save a schedule with its timezone and next execution time.
2. Run one Cron Trigger every minute to find due schedules.
3. Atomically claim each occurrence and start a Workflow with a stable occurrence ID.
4. Execute the bot's task independently of the phone.
5. Save the result to the thread and send a completion notification.
6. Advance the schedule using its timezone, including daylight-saving changes.

Support editing, pausing, and deleting schedules. Define missed-run behavior before release. Retries must reuse the occurrence ID. Deduplicate external actions separately because checkpoint recovery does not guarantee exactly-once side effects.

## Providers and privacy

- Use documented API access first. Subscription login and included usage remain separate integration questions.
- Validate streaming, tool calls, context limits, cancellation, and usage reporting with each chosen model.
- Keep provider request formats outside the app's bot and thread data structures.
- Background work requires server access to credentials and conversation context. Describe that boundary accurately.
- Encrypt provider credentials, keep secrets out of the app bundle, and avoid logging conversation content.
- Decide whether testers bring their own keys or use a funded shared account before inviting them.
- Set per-user usage limits and disclose which provider receives each run's context.

## Budget

Initial target: Supabase Free plus Cloudflare Workers Paid, starting at $5 per month, with model and tool usage billed separately.

- Cron Triggers have no separate scheduling subscription. Execution consumes platform allowances.
- Workflows have step, storage, request, and CPU allowances. The $5 base price is not an unlimited bill.
- Supabase Free has database, file, and transfer limits and can pause inactive projects.
- A free-only beta is possible for light usage, but the paid Workers plan gives more CPU headroom.
- Track usage during the beta. Tester count alone does not determine cost.
- Recheck prices and limits before provisioning. No hosting or load test has been completed.

## Build sequence

### 1. Validate the runtime and providers

- [ ] Prove a streamed reply and a tool call using Venice.
- [ ] Repeat using Nous Portal.
- [x] Run a delegated task through the proposed Cloudflare execution path (verified locally with Wrangler).
- [x] Evaluate Deep Agents compatibility and compare Hermes Agent's integration options if Nous becomes the primary target (local spike and documentation review).
- [x] Verify checkpoint recovery and reconnect behavior (step retry and event replay verified locally).
- [x] Record the chosen runtime and any hosting change (Workers and Workflows retained; no hosting change).
- [ ] Validate the native Expo speech module, device and locale support, and language-asset setup on iPhone.

### 2. Establish the mobile experience

- [ ] Inspect the Grok Bot reference and incorporate Rick's feedback.
- [ ] Present interaction alternatives before implementing substantial UI.
- [ ] Build bot creation, the bot list, and a persistent streamed conversation.
- [ ] Verify keyboard handling, scroll behavior, cancellation, and draft recovery on iPhone.
- [ ] Add dictation with live text, stop, cancel, edit, and explicit send.
- [ ] Verify dictation in airplane mode after asset setup, speech accuracy, finalization delay, permissions, and audio-interruption recovery.

### 3. Add long conversations and delegation

- [ ] Implement the editable brief, compaction, and historical retrieval.
- [ ] Add child task cards, child conversations, and result incorporation.
- [ ] Verify that earlier decisions remain retrievable after compaction.
- [ ] Verify that duplicate sends and concurrent completions preserve consistent state.
- [ ] Verify background completion after locking the phone.

### 4. Add schedules and release the beta

- [ ] Implement schedule creation, editing, pausing, and execution history.
- [ ] Verify timezone handling, retries, and duplicate prevention.
- [ ] Add completion notifications and per-user usage limits.
- [ ] Test cross-user access isolation and credential handling.
- [ ] Invite 20–50 testers through TestFlight and collect task-level feedback.

Each phase depends on the previous phase. No PRs, deployments, or implementation are authorized by this planning document alone.

## Demo to prove

Create a topic bot, build a conversation, delegate research, and continue chatting. Lock the phone. Open the completion notification, inspect the result, and incorporate it into the parent discussion. Schedule a follow-up. Demonstrate the flow with both providers.

## Deferred work

- On-device chat-model execution and chat-model downloads. On-device speech transcription is in scope.
- Autonomous coding environments and arbitrary shell access.
- Image generation, a bot marketplace, and broad provider support.
- Provider subscription authentication without a verified integration path.

Preserve local inference as an option through a separate execution interface with common run events. Expo development builds can include native inference modules later. Local execution will have different background and tool constraints.

## References

- [Expo native modules](https://docs.expo.dev/workflow/customizing/)
- [llama.rn](https://github.com/mybigday/llama.rn)
- [Deep Agents](https://github.com/langchain-ai/deepagents)
- [Hermes Agent](https://github.com/NousResearch/hermes-agent)
- [LangGraph persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence)
- [Venice API](https://venice.ai/venice-api)
- [Nous Portal API](https://portal.nousresearch.com/docs/models-and-api)
- [Cloudflare pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Workflows pricing](https://developers.cloudflare.com/workflows/reference/pricing/)
- [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [Supabase pricing](https://supabase.com/pricing)
- [Apple SpeechAnalyzer](https://developer.apple.com/videos/play/wwdc2025/277/)
- [Expo audio recording](https://docs.expo.dev/versions/latest/sdk/audio/)
