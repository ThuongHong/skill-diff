// End to end: real Pi loads this package, /skill-diff opens the app, and two real Pi agents
// answer through a local mock model server. Needs Pi installed: npm i --no-save @earendil-works/pi-coding-agent
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
let cli = process.env.PI_CLI;
if (!cli) {
  const dir = path.join(root, "node_modules", "@earendil-works", "pi-coding-agent");
  const { bin } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  cli = path.join(dir, typeof bin === "string" ? bin : bin.pi);
}
const timer = setTimeout(() => { console.error("timed out"); process.exit(1); }, 90_000);

// Mock model: reads the skill if one is listed in the system prompt, then answers.
const model = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const { messages } = JSON.parse(body);
  const system = messages.map((m) => (typeof m.content === "string" ? m.content : (m.content || []).map((c) => c.text || "").join(""))).join("\n");
  const skill = system.match(/<location>(.*?)<\/location>/)?.[1];
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const lastText = typeof lastUser?.content === "string" ? lastUser.content : (lastUser?.content || []).map((c) => c.text || "").join("");
  const chunk = (delta, finish_reason = null, usage) => res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: "m", choices: [{ index: 0, delta, finish_reason }], usage })}\n\n`);
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (/Compare Response 1 and Response 2/i.test(lastText)) {
    chunk({ content: JSON.stringify({ only_1: ["item-1"], only_2: ["item-2"], both: ["common"] }) });
    chunk({}, "stop", { prompt_tokens: 90, completion_tokens: 20, total_tokens: 110 });
  } else if (skill && messages.at(-1).role !== "tool") {
    chunk({ role: "assistant", tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "read", arguments: JSON.stringify({ path: skill }) } }] });
    chunk({}, "tool_calls", { prompt_tokens: 150, completion_tokens: 10, total_tokens: 160 });
  } else {
    chunk({ content: skill ? "with skill" : "no skill" });
    chunk({}, "stop", { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 });
  }
  res.end("data: [DONE]\n\n");
});
await new Promise((r) => model.listen(0, "127.0.0.1", r));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "skill-diff-e2e-"));
const agentDir = path.join(home, "agent"), work = path.join(home, "work");
fs.mkdirSync(work, { recursive: true });
fs.cpSync(path.join(root, "examples", "commit-style"), path.join(agentDir, "skills", "commit-style"), { recursive: true });
fs.writeFileSync(path.join(work, "a.txt"), "hi");
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { mock: {
  baseUrl: `http://127.0.0.1:${model.address().port}/v1`, api: "openai-completions", apiKey: "x", models: [{ id: "m" }] } } }));

const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" };
delete env.PI_BIN;
const [bin, pre] = /\.[cm]?js$/i.test(cli) ? [process.execPath, [cli]] : [cli, []];
const pi = spawn(bin, [...pre, "--mode", "rpc", "--no-session", "--model", "mock/m", "-e", root], { cwd: work, env, stdio: ["pipe", "pipe", "inherit"] });
const url = await new Promise((resolve, reject) => {
  let buf = "";
  pi.stdout.setEncoding("utf8").on("data", (d) => {
    buf += d;
    const found = buf.match(/SkillDiff: (http:[^"\\]+)/);
    if (found) resolve(found[1]);
    if (buf.includes('"extension_error"')) reject(new Error(buf));
  });
  pi.on("close", () => reject(new Error("Pi exited: " + buf)));
  pi.stdin.write(JSON.stringify({ id: "1", type: "prompt", message: "/skill-diff commit-style" }) + "\n");
});

const defaults = await (await fetch(url + "/api/defaults")).json();
assert.equal(path.basename(defaults.skill), "commit-style");
assert.equal(fs.realpathSync(defaults.ws), fs.realpathSync(work));
assert.equal(defaults.model, "mock/m");

const post = async (p, body) => {
  const r = await fetch(url + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal(r.status, 200, await r.text());
};
await post("/api/start", { skill: defaults.skill, workspace: defaults.ws, model: defaults.model });
await post("/api/prompt", { text: "Write a commit message" });

const events = [];
let buf = "";
const stream = await fetch(url + "/api/events");
for await (const c of stream.body.pipeThrough(new TextDecoderStream())) {
  buf += c;
  for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
    const e = JSON.parse(buf.slice(6, i));
    events.push(...(e.log ?? [e]));
  }
  if (events.filter((e) => e.type === "run_done").length === 2) break;
}
const done = Object.fromEntries(events.filter((e) => e.type === "run_done").map((e) => [e.side, e.stats]));
assert.deepEqual(events.filter((e) => e.type === "run_skill_read").map((e) => e.side), ["b"]);
assert.equal(done.a.toolCalls, 0);
assert.equal(done.b.toolCalls, 1);
assert.ok(done.a.tokens.total > 0 && done.b.tokens.total > done.a.tokens.total);

await post("/api/compare", {});
const afterEvents = [];
let cbuf = "";
const cstream = await fetch(url + "/api/events");
for await (const c of cstream.body.pipeThrough(new TextDecoderStream())) {
  cbuf += c;
  for (let i; (i = cbuf.indexOf("\n\n")) >= 0; cbuf = cbuf.slice(i + 2)) {
    const e = JSON.parse(cbuf.slice(6, i));
    afterEvents.push(...(e.log ?? [e]));
  }
  if (afterEvents.some((e) => e.type === "run_compare")) break;
}
const cmp = afterEvents.find((e) => e.type === "run_compare");
assert.ok(cmp, "run_compare event missing");
assert.ok(cmp.onlyA.length > 0 && cmp.onlyB.length > 0 && cmp.both.length > 0);
assert.ok(cmp.stats.tokens.total > 0);

// Quitting Pi must also stop the web app.
await new Promise((r) => { pi.removeAllListeners("close"); pi.on("close", r); pi.stdin.end(); });
await assert.rejects(fetch(url));
clearTimeout(timer);
model.close(); model.closeAllConnections();
fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log("e2e ok");
process.exit(0);
