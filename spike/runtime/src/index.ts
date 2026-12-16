import { chat } from "./chat";
import { readDelegation, startDelegation, type DelegationEnv } from "./delegation";
import { providerProbe } from "./probe";
import type { ProviderEnv } from "./providers";

export { ChildWorkflow, ParentWorkflow, RunEvents } from "./delegation";

export default {
  fetch(request: Request, env: ProviderEnv & DelegationEnv): Response | Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      return new Response("Local spike only", { status: 404 });
    }
    if (url.pathname === "/chat") return chat(request, env);
    if (request.method === "POST" && request.headers.has("Origin")) {
      return new Response("Use the local command line", { status: 403 });
    }
    const match = /^\/probe\/(venice|nous)\/(reply|tool)$/.exec(url.pathname);
    if (request.method === "POST" && match) {
      const name = match[1] === "venice" ? "venice" : "nous";
      return providerProbe(name, match[2], env, request.signal);
    }
    if (request.method === "POST" && url.pathname === "/delegation") {
      return startDelegation(env);
    }
    const run = /^\/delegation\/([a-zA-Z0-9_-]+)\/events$/.exec(url.pathname);
    if (request.method === "GET" && run) {
      return readDelegation(env, run[1], url.searchParams.get("after"));
    }
    return new Response("Not found", { status: 404 });
  },
};
