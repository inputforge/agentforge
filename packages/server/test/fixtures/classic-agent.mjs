// A deterministic ACP peer for the full local workflow. All collaboration goes
// through the MCP server advertised by AgentForge in session/new.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { watch } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";

const sessionId = randomUUID();
const pending = new Map();
let serverId;
let model = "small";

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}
function update(data) {
  send({ method: "session/update", params: { sessionId, update: data } });
}
function reply(text) {
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
}
async function call(name, args = {}) {
  const id = randomUUID();
  update({
    sessionUpdate: "tool_call",
    toolCallId: id,
    title: "mcp__agentforge__" + name,
    status: "in_progress",
    rawInput: args,
  });
  const response = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  send({
    id,
    method: "mcp/message",
    params: {
      serverId,
      requestId: id,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        },
      },
    },
  });
  const result = await response;
  if (result.error) throw new Error(result.error.message);
  const body = result.result.content[0].text;
  if (result.result.isError) throw new Error(body);
  update({
    sessionUpdate: "tool_call_update",
    toolCallId: id,
    status: "completed",
    rawOutput: body,
  });
  return JSON.parse(body);
}
function options() {
  return [
    {
      category: "model",
      type: "select",
      id: "model",
      name: "Model",
      currentValue: model,
      options: [
        { name: "Small", value: "small" },
        { name: "Large", value: "large" },
      ],
    },
  ];
}

async function prompt(body) {
  if (body.startsWith("Write a title")) return reply('"Report and review work."');
  assert.ok(serverId, "The agentforge MCP server was not registered");
  if (body === "Close during startup") {
    const all = await call("list_threads");
    const parent = all.find((thread) => thread.self);
    const source = all.find((thread) => thread.title === "Unresponsive provider");
    const child = await call("spawn_agent", {
      kind: "worker",
      customThreadId: source.threadId,
      prompt: "Prepare notes",
    });
    assert.equal(child.parentThreadId, parent.threadId);
    assert.equal(child.status, "running");
    const closed = await call("close_agent", { threadId: child.threadId });
    assert.equal(closed.status, "cancelled");
    assert.deepEqual(await call("close_agent", { threadId: child.threadId }), closed);
    const result = await call("wait_for_threads", {
      threadIds: [child.threadId],
      timeoutSeconds: 2,
    });
    assert.equal(result.finished, true);
    reply("Cancelled during startup.");
  } else if (body.startsWith("[AgentForge delegation cancelled ")) {
    reply("Cancellation acknowledged.");
  } else if (body.startsWith("[AgentForge delegation ")) {
    assert.match(body, /delegation completed/);
    const jobs = await call("list_delegations");
    const job = jobs.find((row) => body.includes(row.threadId));
    assert.equal(job.status, "completed");
    assert.ok(body.includes(job.artifacts[0].id), "Missing artifact in parent completion");
    reply("Received " + job.title + " automatically.");
  } else if (body.startsWith("[Started by") && body.includes("Write the report")) {
    assert.equal(model, "large");
    const path = "report.md";
    await writeFile(path, "# Test report\n\nFirst published version.\n");
    await call("publish_artifact", { path });
    await writeFile(path, "# Test report\n\nFinal published version.\n");
    await call("publish_artifact", { path });
    await writeFile(path, "Unpublished change.\n");
    reply("Saved two report revisions.");
  } else if (body.startsWith("[Started by") && body.includes("Write notes")) {
    await call("create_doc", { title: "Review notes", markdown: "The review is ready." });
    reply("Published the review notes.");
  } else if (body === "Delegate a report and a review") {
    const report = await call("spawn_agent", {
      kind: "worker",
      lifetime: "disposable",
      title: "Report writer",
      model: "large",
      prompt: "Write the report",
    });
    const review = await call("spawn_agent", {
      kind: "worker",
      lifetime: "persistent",
      title: "Reviewer",
      prompt: "Write notes",
    });
    const result = await call("wait_for_threads", {
      threadIds: [report.threadId, review.threadId],
      timeoutSeconds: 10,
    });
    assert.equal(result.finished, true);
    const file = result.threads.find((t) => t.threadId === report.threadId).artifacts[0];
    assert.equal(file.revision, 2);
    assert.match((await call("read_artifact", { id: file.id })).text, /Final published version/);
    reply("Both deliverables verified.");
  } else if (body === "Exercise message recovery") {
    throw new Error("Simulated provider failure");
  } else if (body === "Recover and retry") {
    reply("Recovery confirmed.");
  } else if (body === "Stream a longer reply") {
    // Let the desktop exercise a real queued prompt and scroll up between
    // chunks, independently of the speed of the test machine.
    const resume = watch(join(process.env.AGENTFORGE_CLASSIC_TEST, "continue"));
    try {
      reply("First chunk received.");
      await once(resume, "change", { signal: AbortSignal.timeout(15_000) });
    } finally {
      resume.close();
    }
    reply("\n\nMore detail below.\n".repeat(20));
    reply("\n\nLast chunk received.");
  } else if (body === "Check the queue") {
    reply("Queued follow-up delivered.");
  } else if (body === "Close the reviewer") {
    const jobs = await call("list_delegations");
    const child = jobs.find((item) => item.title === "Reviewer");
    const closed = await call("close_agent", { threadId: child.threadId });
    assert.equal(closed.status, "completed");
    reply("Reviewer closed.");
  } else {
    reply("Follow-up received.");
  }
}

async function handle(method, params) {
  switch (method) {
    case "initialize":
      if (process.argv.includes("--stall")) return new Promise(() => {});
      return {
        protocolVersion: 1,
        agentCapabilities: { mcpCapabilities: { acp: true }, sessionCapabilities: { options: {} } },
      };
    case "session/new":
      serverId = params.mcpServers.find(
        (entry) => entry.name === "agentforge" && entry.type === "acp",
      )?.serverId;
      return { sessionId, configOptions: options() };
    case "session/options":
      return { configOptions: options() };
    case "session/set_config_option":
      model = params.value;
      return { configOptions: options() };
    case "session/prompt":
      await prompt(params.prompt.findLast((part) => part.type === "text").text);
      return { stopReason: "end_turn" };
    default:
      throw new Error("Unexpected method " + method);
  }
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  const { id, method, params, result, error } = JSON.parse(line);
  if (!method) {
    const request = pending.get(id);
    pending.delete(id);
    if (error) request.reject(new Error(error.message));
    else request.resolve(result);
    return;
  }
  if (id === undefined) return;
  try {
    send({ id, result: await handle(method, params) });
  } catch (failure) {
    send({ id, error: { code: -32000, message: failure.message } });
  }
});
