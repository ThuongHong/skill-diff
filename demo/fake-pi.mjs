// Scripted stand-in for `pi --mode rpc`, used by `npm run demo` and the tests.
// It speaks the same JSONL protocol but calls no model: all replies and token counts are made up.
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const at = argv.indexOf("--skill");
const noTools = argv.includes("--no-tools");
const file = at >= 0 ? path.join(argv[at + 1], "SKILL.md") : null;
const body = file ? fs.readFileSync(file, "utf8") : "";
const name = body.match(/^name:\s*(.+)$/m)?.[1].trim();
const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
let toolCalls = 0, loaded = false, aborted = false;

const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const spend = (i, o) => { tokens.input += i; tokens.output += o; tokens.total += i + o; };

function compareReply(message) {
  const m = message.match(/Response 1:\s*([\s\S]*?)\n+Response 2:\s*([\s\S]*)$/i);
  const r1 = m ? m[1] : "";
  const r2 = m ? m[2] : "";

  const extractReview = (text) => {
    const items = [];
    if (/parser\.ts/i.test(text)) items.push("missing null check in parser.ts");
    if (/timeout/i.test(text)) items.push("no test for timeout");
    if (/utils\.ts/i.test(text)) items.push("naming suggestion in utils.ts");
    return items;
  };

  let only_1 = [], only_2 = [], both = [];
  if (/JSONL RPC|viewBox|basic SVG|box layout/i.test(r1 + "\n" + r2)) {
    const skillItems = ["grouped client/server/worker zones", "labeled JSONL RPC and SSE arrows", "accessible SVG viewBox and legend"];
    const baseItems = ["minimal unstyled box layout"];
    const firstHasSkill = /JSONL RPC|viewBox|Grouped zones/i.test(r1);
    const secondHasSkill = /JSONL RPC|viewBox|Grouped zones/i.test(r2);
    if (firstHasSkill !== secondHasSkill) {
      only_1 = firstHasSkill ? skillItems : baseItems;
      only_2 = secondHasSkill ? skillItems : baseItems;
      both = ["writes self-contained architecture.html", "includes UI, server, and two Pi agents"];
    }
  } else if (/parser\.ts|utils\.ts|queue\.ts|timeout/i.test(r1 + "\n" + r2)) {
    const f1 = extractReview(r1), f2 = extractReview(r2);
    only_1 = f1.filter((x) => !f2.includes(x));
    only_2 = f2.filter((x) => !f1.includes(x));
    if (/queue\.ts/i.test(r1) && /queue\.ts/i.test(r2)) both.push("race condition in queue.ts");
  } else if (/fix\(auth\):/i.test(r1) !== /fix\(auth\):/i.test(r2)) {
    const firstConventional = /fix\(auth\):/i.test(r1);
    only_1 = [firstConventional ? "follows conventional commit format" : "short free-form message"];
    only_2 = [firstConventional ? "short free-form message" : "follows conventional commit format"];
    both = ["summarizes the auth fix"];
  } else {
    if (r1.trim()) only_1 = ["unique points in response 1"];
    if (r2.trim()) only_2 = ["unique points in response 2"];
    if (r1.trim() && r2.trim()) both = ["addresses the same prompt"];
  }
  return JSON.stringify({ only_1, only_2, both });
}

async function streamBlock(index, kind, text, slow) {
  const deltaType = kind === "thinking" ? "thinking_delta" : "text_delta";
  for (const delta of text.match(/[^]{1,5}/g) || []) {
    if (aborted) break;
    send({ type: "message_update", assistantMessageEvent: { type: deltaType, contentIndex: index, delta } });
    await wait(slow ? 200 : 35);
  }
}

async function answer(message) {
  const slow = /slow/i.test(message);
  if (noTools) {
    const text = compareReply(message);
    send({ type: "message_start", message: { role: "assistant", content: [] } });
    await streamBlock(0, "text", text, false);
    if (!aborted) spend(600, 80);
    send({ type: "message_end", message: { role: "assistant", stopReason: aborted ? "aborted" : "stop" } });
    send({ type: "agent_settled", aborted });
    return;
  }

  const isDiagram = name === "diagram-design" || /diagram|architecture/i.test(message);
  const isReview = !isDiagram && (name === "code-review" || /review|bug|queue|parser/i.test(message));
  if (!aborted && name && !loaded && (isDiagram || isReview || /commit/i.test(message))) {
    loaded = true; toolCalls++; spend(1500, 30);
    send({ type: "tool_execution_start", toolCallId: "t1", toolName: "read", args: { path: `${name}/SKILL.md` } });
    await wait(250);
    send({ type: "tool_execution_end", toolCallId: "t1", toolName: "read", result: { content: [{ type: "text", text: body }] }, isError: false });
  }

  if (!aborted && isDiagram) {
    const outPath = path.join(process.cwd(), "architecture.html");
    toolCalls++; spend(1100, 180);
    send({ type: "tool_execution_start", toolCallId: "t2", toolName: "write", args: { path: "architecture.html" } });
    await wait(160);
    const html = name && loaded
      ? "<!doctype html><html><body><svg viewBox='0 0 800 400'><title>SkillDiff Architecture</title></svg></body></html>\n"
      : "<!doctype html><html><body><svg viewBox='0 0 600 300'></svg></body></html>\n";
    fs.writeFileSync(outPath, html, "utf8");
    send({ type: "tool_execution_end", toolCallId: "t2", toolName: "write", result: { content: [{ type: "text", text: "Wrote architecture.html" }] }, isError: false });
  } else if (!aborted && name && /write file/i.test(message)) {
    const outPath = path.join(process.cwd(), "note.txt");
    toolCalls++; spend(800, 25);
    send({ type: "tool_execution_start", toolCallId: "t2", toolName: "write", args: { path: "note.txt" } });
    await wait(100);
    fs.writeFileSync(outPath, `created by ${name}\n`, "utf8");
    send({ type: "tool_execution_end", toolCallId: "t2", toolName: "write", result: { content: [{ type: "text", text: "Wrote note.txt" }] }, isError: false });
  }

  let thinking = "";
  let text;
  if (/write file/i.test(message)) {
    text = name ? "Created `note.txt` in the workspace." : "No file was created.";
  } else if (isDiagram) {
    thinking = name && loaded
      ? "Grouping components into Client, Server, and Worker zones with orthogonal JSONL/SSE routing and accessible SVG viewBox."
      : "Planning a quick SVG layout of SkillDiff components.";
    text = name && loaded
      ? "Created `architecture.html` using **diagram-design**:\n- **Grouped zones**: Client (`public/index.html`), Server (`src/server.mjs`), and Workers (Side A, Side B, blind comparator)\n- **Labeled routing**: orthogonal arrows for HTTP/SSE and JSONL RPC over `stdio`\n- **Self-contained SVG**: explicit `viewBox`, system font stack, and compact legend"
      : "Created `architecture.html` with a basic SVG box layout covering the browser UI, server, and two Pi processes.";
  } else if (isReview) {
    thinking = name && loaded
      ? "Applying code-review checklist: edge cases, concurrency, error handling, and tests."
      : "Scanning files for obvious issues and style improvements.";
    text = name && loaded
      ? "### High\n- **race condition in queue.ts**: concurrent dequeue can process the same job twice.\n- **missing null check in parser.ts**: `parseHeader(null)` throws instead of returning an error.\n\n### Medium\n- **no test for timeout**: retry path on socket timeout is untested."
      : "- Possible **race condition in queue.ts** when workers pop concurrently.\n- Minor **naming suggestion in utils.ts**: rename `tmp` to `buffer`.";
  } else {
    text = name && loaded
      ? "```\nfix(auth): refresh session before it expires\n```\n\nFollows the `type(scope): summary` format from **" + name + "**."
      : "```\nFixed the login bug\n```\n\nYou could add more detail about the cause.";
  }

  send({ type: "message_start", message: { role: "assistant", content: [] } });
  let idx = 0;
  if (!aborted && thinking) {
    await streamBlock(idx++, "thinking", thinking, slow);
  }
  if (!aborted) {
    await streamBlock(idx, "text", text, slow);
  }
  if (!aborted) spend(1200, 60);
  send({ type: "message_end", message: { role: "assistant", stopReason: aborted ? "aborted" : "stop" } });
  send({ type: "agent_settled", aborted });
}

const handlers = {
  get_state: () => ({ model: { provider: "demo", id: "scripted" } }),
  get_commands: () => ({ commands: name ? [{ name: `skill:${name}`, source: "skill" }] : [] }),
  get_session_stats: () => ({ toolCalls, tokens, cost: 0 }),
  abort: () => { aborted = true; },
  prompt: (c) => { aborted = false; setTimeout(answer, 0, c.message); return { disposition: "started" }; },
};
let buf = "";
process.stdin.setEncoding("utf8").on("data", (d) => {
  buf += d;
  for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
    const c = JSON.parse(buf.slice(0, i));
    if (handlers[c.type]) send({ id: c.id, type: "response", command: c.type, success: true, data: handlers[c.type](c) });
  }
}).on("end", () => process.exit(0));
