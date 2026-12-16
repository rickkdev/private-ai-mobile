import { FakeListChatModel } from "@langchain/core/utils/testing";
import { MemorySaver } from "@langchain/langgraph-checkpoint";
import { createDeepAgent } from "deepagents/browser";

export default {
  async fetch() {
    const agent = createDeepAgent({
      model: new FakeListChatModel({ responses: ["Mock reply"] }),
      checkpointer: new MemorySaver(),
    });
    const config = { configurable: { thread_id: "local-evaluation" } };
    await agent.invoke({ messages: [{ role: "user", content: "First turn" }] }, config);
    const result = await agent.invoke({ messages: [{ role: "user", content: "Second turn" }] }, config);
    const messages = result.messages.map((message) => message.content);
    return Response.json({ messages }, {
      status: messages.join("|") === "First turn|Mock reply|Second turn|Mock reply" ? 200 : 500,
    });
  },
};
