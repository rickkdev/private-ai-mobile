import { DurableObject, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

type ChildInput = { parentId: string; values: number[] };
type ChildResult = { total: number; checkpoint: string };
type DelegationEvent =
  | { type: "run.started" }
  | { type: "child.delegated"; childId: string }
  | { type: "child.checkpoint"; checkpoint: string }
  | { type: "child.attempt"; attempt: number; checkpoint: string }
  | { type: "child.completed"; result: ChildResult }
  | { type: "run.completed"; result: ChildResult }
  | { type: "run.failed" };

export interface DelegationEnv {
  PARENT: Workflow;
  CHILD: Workflow<ChildInput>;
  RUN_EVENTS: DurableObjectNamespace<RunEvents>;
}

export class RunEvents extends DurableObject<unknown> {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS events (
      sequence INTEGER PRIMARY KEY,
      event_key TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL
    )`);
  }

  append(key: string, event: DelegationEvent) {
    this.ctx.storage.sql.exec(
      "INSERT INTO events (event_key, payload) VALUES (?, ?) ON CONFLICT (event_key) DO NOTHING",
      key, JSON.stringify(event),
    );
  }

  after(sequence: number) {
    return this.ctx.storage.sql.exec<{ sequence: number; payload: string }>(
      "SELECT sequence, payload FROM events WHERE sequence > ? ORDER BY sequence",
      sequence,
    ).toArray().map((row) => ({ sequence: row.sequence, ...JSON.parse(row.payload) as DelegationEvent }));
  }
}

function log(env: DelegationEnv, runId: string) {
  return env.RUN_EVENTS.get(env.RUN_EVENTS.idFromName(runId));
}

export class ParentWorkflow extends WorkflowEntrypoint<DelegationEnv> {
  async run(event: WorkflowEvent<unknown>, step: WorkflowStep) {
    const runId = event.instanceId;
    const events = log(this.env, runId);
    const childId = `${runId}-child`;
    try {
      await step.do("delegate task", async () => {
        await events.append("start", { type: "run.started" });
        await events.append("delegate", { type: "child.delegated", childId });
        const batch = await this.env.CHILD.createBatch({
          instances: [{ id: childId, params: { parentId: runId, values: [7, 5] } }],
        });
        if (batch.errors.some(({ code }) => code !== 10405)) {
          throw new Error("Could not start child workflow");
        }
      });
      for (let poll = 0; poll < 20; poll++) {
        const child = await step.do(`check child ${poll}`, async () => {
          const { status, output } = await (await this.env.CHILD.get(childId)).status();
          if (status !== "complete") return { status };
          const result = output as Partial<ChildResult> | undefined;
          if (typeof result?.total !== "number" || typeof result.checkpoint !== "string") {
            throw new Error("Invalid child workflow output");
          }
          return { status, result: { total: result.total, checkpoint: result.checkpoint } };
        });
        if (child.status === "complete") {
          const { result } = child;
          await step.do("record parent result", async () =>
            events.append("terminal", { type: "run.completed", result }));
          return result;
        }
        if (["errored", "terminated", "unknown"].includes(child.status)) {
          throw new Error(`Child workflow ended with status: ${child.status}`);
        }
        await step.sleep(`wait for child ${poll}`, "1 second");
      }
      throw new Error("Child workflow did not finish in time");
    } catch (error) {
      await step.do("record parent failure", async () =>
        events.append("terminal", { type: "run.failed" }));
      throw error;
    }
  }
}

export class ChildWorkflow extends WorkflowEntrypoint<DelegationEnv, ChildInput> {
  async run(event: WorkflowEvent<ChildInput>, step: WorkflowStep) {
    const events = log(this.env, event.payload.parentId);
    const checkpoint = await step.do("prepare inputs", async () => ({
      id: crypto.randomUUID(), values: event.payload.values,
    }));
    const result = await step.do("sum checkpointed inputs", {
      retries: { limit: 1, delay: "2 seconds" },
      timeout: "5 seconds",
    }, async ({ attempt }) => {
      await events.append("checkpoint", { type: "child.checkpoint", checkpoint: checkpoint.id });
      await events.append(`attempt-${attempt}`, {
        type: "child.attempt", attempt, checkpoint: checkpoint.id,
      });
      if (attempt === 1) throw new Error("Injected transient failure");
      return { total: checkpoint.values.reduce((sum, value) => sum + value, 0), checkpoint: checkpoint.id };
    });
    await step.do("record child result", async () =>
      events.append("child-result", { type: "child.completed", result }));
    return result;
  }
}

export async function startDelegation(env: DelegationEnv) {
  const { id } = await env.PARENT.create();
  return Response.json({ runId: id }, { status: 202 });
}

export async function readDelegation(env: DelegationEnv, runId: string, cursor: string | null) {
  const after = cursor === null ? 0 : Number(cursor);
  if ((cursor !== null && !/^\d+$/.test(cursor)) || !Number.isSafeInteger(after)) {
    return new Response("Invalid sequence cursor", { status: 400 });
  }
  const events = await log(env, runId).after(after);
  return Response.json({ events, nextAfter: events.at(-1)?.sequence ?? after }, {
    headers: { "Cache-Control": "no-store" },
  });
}
