// Scripted stand-in for `pi --mode rpc`, used by `npm run demo` and the tests.
// It speaks the same JSONL protocol but calls no model: all replies and token counts are made up.
import fs from "node:fs";
import os from "node:os";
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

function buildDiagramHtml(withSkill) {
  const wrap = (svg) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#fff;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
body{display:grid;place-items:center;padding:12px}svg{width:100%;height:auto;max-height:100%;display:block}
</style></head><body>${svg}</body></html>\n`;

  if (!withSkill) {
    return wrap(`<svg viewBox="0 0 600 340" role="img" aria-label="SkillDiff basic architecture">
<defs><marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1L10 5L0 9z" fill="#666"/></marker></defs>
<rect x="210" y="24" width="180" height="48" fill="#eee" stroke="#888"/>
<text x="300" y="53" text-anchor="middle" font-size="13" fill="#222">Browser UI</text>
<line x1="300" y1="72" x2="300" y2="122" stroke="#666" marker-end="url(#a)"/>
<rect x="200" y="128" width="200" height="54" fill="#eee" stroke="#888"/>
<text x="300" y="160" text-anchor="middle" font-size="13" fill="#222">Node Server</text>
<line x1="250" y1="182" x2="155" y2="244" stroke="#666" marker-end="url(#a)"/>
<line x1="350" y1="182" x2="445" y2="244" stroke="#666" marker-end="url(#a)"/>
<rect x="65" y="250" width="170" height="52" fill="#eee" stroke="#888"/>
<text x="150" y="281" text-anchor="middle" font-size="13" fill="#222">Pi Agent A</text>
<rect x="365" y="250" width="170" height="52" fill="#eee" stroke="#888"/>
<text x="450" y="281" text-anchor="middle" font-size="13" fill="#222">Pi Agent B</text>
</svg>`);
  }

  return wrap(`<svg viewBox="0 0 640 410" role="img" aria-label="SkillDiff Architecture">
<title>SkillDiff Architecture</title>
<defs>
  <marker id="ar" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1.5L9 5L0 8.5z" fill="#586163"/></marker>
  <marker id="ar-t" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1.5L9 5L0 8.5z" fill="#0f766e"/></marker>
  <marker id="ar-b" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1.5L9 5L0 8.5z" fill="#2563eb"/></marker>
</defs>
<text x="20" y="24" font-size="14" font-weight="700" fill="#202526">SkillDiff Architecture</text>
<text x="20" y="38" font-size="10" fill="#626b6d">Zero-dependency local workbench · 127.0.0.1 only</text>

<rect x="20" y="50" width="600" height="74" rx="8" fill="#f7f8f8" stroke="#e2e6e6"/>
<text x="32" y="65" font-size="9" font-weight="700" letter-spacing="0.06em" fill="#626b6d">ENTRYPOINTS &amp; CLIENT</text>
<rect x="32" y="73" width="224" height="40" rx="6" fill="#fff" stroke="#c4cbcc"/>
<text x="144" y="90" text-anchor="middle" font-size="10.5" font-weight="600" fill="#202526">bin/skill-diff.mjs · extensions/skill-diff.js</text>
<text x="144" y="104" text-anchor="middle" font-size="9.5" fill="#626b6d">CLI launcher &amp; Pi /skill-diff command</text>
<rect x="276" y="73" width="332" height="40" rx="6" fill="#fff" stroke="#c4cbcc"/>
<text x="442" y="90" text-anchor="middle" font-size="10.5" font-weight="600" fill="#202526">public/index.html</text>
<text x="442" y="104" text-anchor="middle" font-size="9.5" fill="#626b6d">Split Chat · Final Answer · Output Preview · Blind Diff</text>

<path d="M144 113V168" fill="none" stroke="#586163" stroke-width="1.3" marker-end="url(#ar)"/>
<rect x="116" y="125" width="56" height="14" rx="3" fill="#fff"/>
<text x="144" y="135" text-anchor="middle" font-size="9" fill="#586163">open()</text>

<path d="M442 117V166" fill="none" stroke="#586163" stroke-width="1.3" marker-start="url(#ar)" marker-end="url(#ar)"/>
<rect x="394" y="125" width="96" height="14" rx="3" fill="#fff"/>
<text x="442" y="135" text-anchor="middle" font-size="9" fill="#586163">HTTP POST / SSE</text>

<rect x="20" y="148" width="600" height="90" rx="8" fill="#f7f8f8" stroke="#e2e6e6"/>
<text x="32" y="163" font-size="9" font-weight="700" letter-spacing="0.06em" fill="#626b6d">LOCAL SERVER (src/server.mjs · 127.0.0.1)</text>
<rect x="32" y="171" width="276" height="56" rx="6" fill="#fff" stroke="#c4cbcc"/>
<text x="170" y="188" text-anchor="middle" font-size="10.5" font-weight="600" fill="#202526">HTTP API &amp; Security Guard</text>
<text x="170" y="203" text-anchor="middle" font-size="9.5" fill="#586163">/api/start · /prompt · /compare · /file</text>
<text x="170" y="217" text-anchor="middle" font-size="9" fill="#626b6d">Host/Origin check · path guard · CSP sandbox</text>
<rect x="324" y="171" width="284" height="56" rx="6" fill="#fff" stroke="#c4cbcc"/>
<text x="466" y="188" text-anchor="middle" font-size="10.5" font-weight="600" fill="#202526">Session Orchestrator &amp; Agent RPC</text>
<text x="466" y="203" text-anchor="middle" font-size="9.5" fill="#586163">SSE /api/events + replay · snapshot file diff</text>
<text x="466" y="217" text-anchor="middle" font-size="9" fill="#626b6d">LF-only JSONL stdio · wait for agent_settled</text>

<path d="M121 238V290" fill="none" stroke="#586163" stroke-width="1.3" marker-end="url(#ar)"/>
<path d="M317 238V290" fill="none" stroke="#0f766e" stroke-width="1.4" marker-end="url(#ar-t)"/>
<path d="M516 238V290" fill="none" stroke="#2563eb" stroke-width="1.3" marker-end="url(#ar-b)"/>
<rect x="166" y="247" width="108" height="14" rx="3" fill="#fff"/>
<text x="220" y="257" text-anchor="middle" font-size="9" fill="#586163">JSONL RPC (stdio)</text>
<rect x="468" y="247" width="96" height="14" rx="3" fill="#fff"/>
<text x="516" y="257" text-anchor="middle" font-size="9" fill="#1e40af">blind A/B compare</text>

<rect x="20" y="270" width="600" height="106" rx="8" fill="#f7f8f8" stroke="#e2e6e6"/>
<text x="32" y="285" font-size="9" font-weight="700" letter-spacing="0.06em" fill="#626b6d">PI RPC SUBPROCESSES &amp; ISOLATED WORKSPACES</text>
<rect x="32" y="294" width="178" height="42" rx="6" fill="#fff" stroke="#c4cbcc"/>
<text x="121" y="311" text-anchor="middle" font-size="10.5" font-weight="600" fill="#202526">Side A · Baseline</text>
<text x="121" y="325" text-anchor="middle" font-size="9.5" fill="#586163">pi --mode rpc --no-skills</text>
<rect x="224" y="294" width="186" height="42" rx="6" fill="#f0fdfa" stroke="#0f766e" stroke-width="1.5"/>
<text x="317" y="311" text-anchor="middle" font-size="10.5" font-weight="600" fill="#0f766e">Side B · Skill Under Test</text>
<text x="317" y="325" text-anchor="middle" font-size="9.5" fill="#0f766e">pi --mode rpc --skill &lt;path&gt;</text>
<rect x="424" y="294" width="184" height="42" rx="6" fill="#eff6ff" stroke="#2563eb"/>
<text x="516" y="311" text-anchor="middle" font-size="10.5" font-weight="600" fill="#1e40af">Blind Comparator</text>
<text x="516" y="325" text-anchor="middle" font-size="9.5" fill="#1e40af">--no-skills --no-tools</text>
<rect x="32" y="344" width="378" height="22" rx="4" fill="#fff" stroke="#c4cbcc" stroke-dasharray="3 2"/>
<text x="221" y="358" text-anchor="middle" font-size="9.5" fill="#586163">Isolated copies: %TMP%/skill-diff/a &amp; /b (skills filtered)</text>
<rect x="424" y="344" width="184" height="22" rx="4" fill="#fff" stroke="#dfe3e6"/>
<text x="516" y="358" text-anchor="middle" font-size="9.5" fill="#586163">Randomized order · separate tokens</text>

<rect x="20" y="387" width="10" height="10" rx="2" fill="#fff" stroke="#c4cbcc"/><text x="35" y="395" font-size="9.5" fill="#586163">Baseline</text>
<rect x="96" y="387" width="10" height="10" rx="2" fill="#f0fdfa" stroke="#0f766e"/><text x="111" y="395" font-size="9.5" fill="#0f766e">With skill</text>
<rect x="176" y="387" width="10" height="10" rx="2" fill="#eff6ff" stroke="#2563eb"/><text x="191" y="395" font-size="9.5" fill="#1e40af">Blind comparator</text>
<rect x="292" y="387" width="10" height="10" rx="2" fill="#fff" stroke="#c4cbcc" stroke-dasharray="2 1.5"/><text x="307" y="395" font-size="9.5" fill="#586163">Isolated workspace copy</text>
</svg>`);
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

  if (!aborted && !name && /leak skill/i.test(message)) {
    toolCalls++; spend(1500, 30);
    send({ type: "tool_execution_start", toolCallId: "t1", toolName: "read", args: { path: "leaked/SKILL.md" } });
    await wait(120);
    send({ type: "tool_execution_end", toolCallId: "t1", toolName: "read", result: { content: [{ type: "text", text: "leaked" }] }, isError: false });
  }

  if (!aborted && /write outside/i.test(message)) {
    const extPath = path.join(os.tmpdir(), "shared-outside.html");
    toolCalls++; spend(700, 20);
    send({ type: "tool_execution_start", toolCallId: "t3", toolName: "write", args: { path: extPath } });
    await wait(80);
    send({ type: "tool_execution_end", toolCallId: "t3", toolName: "write", result: { content: [{ type: "text", text: "Wrote outside" }] }, isError: false });
  }

  if (!aborted && isDiagram) {
    const outPath = path.join(process.cwd(), "architecture.html");
    toolCalls++; spend(1100, 180);
    send({ type: "tool_execution_start", toolCallId: "t2", toolName: "write", args: { path: "architecture.html" } });
    await wait(160);
    fs.writeFileSync(outPath, buildDiagramHtml(!!(name && loaded)), "utf8");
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
