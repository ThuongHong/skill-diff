import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const skill = path.join(root, "examples", "commit-style");
const PORT = 4399, base = `http://127.0.0.1:${PORT}`;
let server;

const post = async (url, body = {}, headers = {}) => {
  const r = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
async function log() {
  const ctl = new AbortController();
  const r = await fetch(base + "/api/events", { signal: ctl.signal });
  let s = "";
  for await (const c of r.body.pipeThrough(new TextDecoderStream())) if ((s += c).includes("\n\n")) break;
  ctl.abort();
  return JSON.parse(s.slice(6, s.indexOf("\n\n"))).log;
}
async function finished() {
  for (let i = 0; i < 100; i++) {
    const l = await log(), done = l.filter((e) => e.type === "run_done");
    if (done.length === 2) return { log: l, a: done.find((e) => e.side === "a"), b: done.find((e) => e.side === "b") };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("timed out");
}
const readBy = (l) => l.filter((e) => e.type === "run_skill_read").map((e) => e.side).sort();

before(async () => {
  server = spawn(process.execPath, ["bin/skill-diff.mjs"], { cwd: root, env: { ...process.env, PORT, PI_BIN: path.join(root, "demo", "fake-pi.mjs"), PI_ARGS: "" } });
  await new Promise((r) => server.stdout.once("data", r));
});
after(() => server.kill());

test("runs both sides and reports which one read the skill", async () => {
  assert.equal((await post("/api/start", { skill })).status, 200);
  await post("/api/prompt", { text: "Write a commit message" });
  const r = await finished();
  assert.deepEqual(readBy(r.log), ["b"]);
  assert.equal(r.a.stats.toolCalls, 0);
  assert.equal(r.b.stats.toolCalls, 1);
  assert.ok(r.a.ms > 0 && r.b.ms > 0);
});

test("does not claim a skill was read when it was not", async () => {
  await post("/api/start", { skill });
  await post("/api/prompt", { text: "hello" });
  assert.deepEqual(readBy((await finished()).log), []);
});

test("compares two skills", async () => {
  await post("/api/start", { skill, baseline: path.join(skill, "SKILL.md") });
  await post("/api/prompt", { text: "Write a commit message" });
  assert.deepEqual(readBy((await finished()).log), ["a", "b"]);
});

test("copies the workspace without the skill under test", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "skill-diff-ws-"));
  fs.writeFileSync(path.join(ws, "a.txt"), "hi");
  fs.cpSync(skill, path.join(ws, "skills", "x"), { recursive: true });
  const r = await post("/api/start", { skill: path.join(ws, "skills", "x"), workspace: ws });
  assert.equal(r.status, 200, r.error);
  const { dirs } = (await log()).find((e) => e.type === "run_ready");
  for (const d of Object.values(dirs)) {
    assert.ok(fs.existsSync(path.join(d, "a.txt")));
    assert.ok(!fs.existsSync(path.join(d, "skills", "x")));
  }
  fs.rmSync(ws, { recursive: true });
});

test("stops both sides", async () => {
  await post("/api/start", { skill });
  await post("/api/prompt", { text: "slow" });
  assert.equal((await post("/api/prompt", { text: "again" })).status, 400);
  await post("/api/abort");
  const r = await finished();
  assert.ok(r.a.aborted && r.b.aborted);
});

test("rejects bad skills and other origins", async () => {
  assert.match((await post("/api/start", { skill: "/nope" })).error, /SKILL\.md/);
  assert.equal((await post("/api/start", { skill }, { origin: "http://evil.example" })).status, 403);
});

test("reports changed files in isolated workspace", async () => {
  assert.equal((await post("/api/start", { skill })).status, 200);
  await post("/api/prompt", { text: "write file" });
  const r = await finished();
  assert.deepEqual(r.a.files, []);
  assert.deepEqual(r.b.files, [{ path: "note.txt", status: "added" }]);
});

test("summarizes differences via blind comparison with separate stats", async () => {
  const reviewSkill = path.join(root, "examples", "code-review");
  assert.equal((await post("/api/start", { skill: reviewSkill })).status, 200);
  assert.equal((await post("/api/compare")).status, 400);
  await post("/api/prompt", { text: "Review src/queue.ts and src/parser.ts for bugs" });
  const r = await finished();
  const beforeA = r.a.stats.tokens.total, beforeB = r.b.stats.tokens.total;

  for (let i = 0; i < 3; i++) {
    assert.equal((await post("/api/compare")).status, 200);
    const cmp = (await log()).filter((e) => e.type === "run_compare").at(-1);
    assert.ok(cmp, "run_compare event missing");
    assert.ok(cmp.onlyB.includes("missing null check in parser.ts"));
    assert.ok(cmp.onlyB.includes("no test for timeout"));
    assert.ok(cmp.onlyA.includes("naming suggestion in utils.ts"));
    assert.ok(cmp.both.includes("race condition in queue.ts"));
    assert.ok(cmp.stats?.tokens?.total > 0);
  }
  const latest = await finished();
  assert.equal(latest.a.stats.tokens.total, beforeA);
  assert.equal(latest.b.stats.tokens.total, beforeB);
});

test("supports shared workspace without copying", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "skill-diff-shared-"));
  fs.writeFileSync(path.join(ws, "a.txt"), "hi");
  const r = await post("/api/start", { skill, workspace: ws, copyWorkspace: false });
  assert.equal(r.status, 200, r.error);
  const ready = (await log()).find((e) => e.type === "run_ready");
  assert.equal(ready.isolated, false);
  assert.equal(fs.realpathSync(ready.dirs.a), fs.realpathSync(ws));
  assert.equal(fs.realpathSync(ready.dirs.b), fs.realpathSync(ws));
  // Switch away from ws so Windows releases the child processes' cwd handle before cleanup.
  assert.equal((await post("/api/start", { skill })).status, 200);
  fs.rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("runs diagram-design demo and compares outputs accurately", async () => {
  const diagramSkill = path.join(root, "examples", "diagram-design");
  assert.equal((await post("/api/start", { skill: diagramSkill })).status, 200);
  await post("/api/prompt", { text: "Draw an architecture diagram of SkillDiff and save it to architecture.html" });
  const r = await finished();
  assert.deepEqual(readBy(r.log), ["b"]);
  assert.deepEqual(r.a.files, [{ path: "architecture.html", status: "added" }]);
  assert.deepEqual(r.b.files, [{ path: "architecture.html", status: "added" }]);

  for (let i = 0; i < 3; i++) {
    assert.equal((await post("/api/compare")).status, 200);
    const cmp = (await log()).filter((e) => e.type === "run_compare").at(-1);
    assert.ok(cmp.onlyB.includes("grouped client/server/worker zones"));
    assert.ok(cmp.onlyB.includes("labeled JSONL RPC and SSE arrows"));
    assert.ok(cmp.onlyA.includes("minimal unstyled box layout"));
    assert.ok(cmp.both.includes("writes self-contained architecture.html"));
  }

  const resA = await fetch(base + "/api/file?side=a&path=architecture.html");
  assert.equal(resA.status, 200);
  assert.match(resA.headers.get("content-type"), /text\/html/);
  assert.match(resA.headers.get("content-security-policy"), /default-src 'none'/);
  assert.match(await resA.text(), /<svg/);

  const resB = await fetch(base + "/api/file?side=b&path=architecture.html");
  assert.equal(resB.status, 200);
  assert.match(await resB.text(), /SkillDiff Architecture/);

  assert.equal((await fetch(base + "/api/file?side=a&path=../package.json")).status, 403);
  assert.equal((await fetch(base + "/api/file?side=a&path=../../etc/passwd")).status, 403);
});

test("warns when baseline reads a skill (skill leak)", async () => {
  assert.equal((await post("/api/start", { skill })).status, 200);
  await post("/api/prompt", { text: "leak skill" });
  const r = await finished();
  assert.deepEqual(r.log.filter((e) => e.type === "run_skill_leak").map((e) => e.side), ["a"]);
});

test("warns when an agent writes outside its isolated workspace", async () => {
  assert.equal((await post("/api/start", { skill })).status, 200);
  await post("/api/prompt", { text: "write outside" });
  const r = await finished();
  const leaks = r.log.filter((e) => e.type === "run_outside_write");
  assert.deepEqual(leaks.map((e) => e.side).sort(), ["a", "b"]);
  assert.ok(leaks.every((e) => /shared-outside\.html/.test(e.path)));
});
