// SkillDiff: runs two Pi processes in parallel that differ only in the skill they load.
import crypto from "node:crypto";
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";

const PAGE = fileURLToPath(new URL("../public/index.html", import.meta.url));
const DEFAULT_PORT = 4317;
let config = {}; // what open() was called with
const RUNS = path.join(os.tmpdir(), "skill-diff");
const EXTRA = (process.env.PI_ARGS || "").split(" ").filter(Boolean);
const SIDES = ["a", "b"]; // a = baseline (no skill, or another skill), b = the skill under test
const MAX_SNAPSHOT_FILES = 5000;
const MAX_HASH_BYTES = 2 * 1024 * 1024;

// ---------- locate pi ----------
function piCommand() {
  const viaNode = (f) => (/\.[cm]?js$/.test(f) ? [process.execPath, [f]] : [f, []]);
  if (config.pi) return config.pi;
  if (process.env.PI_BIN) return viaNode(process.env.PI_BIN);
  if (process.platform !== "win32") return ["pi", []];
  // Windows: npm creates pi.cmd, which spawn cannot run directly, so run the JS entry point instead.
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    if (fs.existsSync(path.join(dir, "pi.exe"))) return [path.join(dir, "pi.exe"), []];
    if (!fs.existsSync(path.join(dir, "pi.cmd"))) continue;
    for (const root of [path.join(dir, "node_modules"), path.join(dir, "..")]) {
      const pkgDir = path.join(root, "@earendil-works", "pi-coding-agent");
      try {
        const { bin } = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
        return viaNode(path.join(pkgDir, typeof bin === "string" ? bin : bin.pi));
      } catch {}
    }
  }
  throw new Error("Could not find pi. Set PI_BIN to Pi's cli.js.");
}

const expand = (p) => path.resolve(p.trim().replace(/^~(?=$|[\\/])/, os.homedir()));
const inside = (child, parent) => {
  const r = path.relative(parent, child);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};

// ---------- workspace snapshot & file diff ----------
async function snapshotDir(root) {
  const map = new Map();
  async function walk(dir) {
    if (map.size >= MAX_SNAPSHOT_FILES) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (map.size >= MAX_SNAPSHOT_FILES) return;
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        try {
          const st = await fsp.stat(full);
          const rel = path.relative(root, full).replaceAll("\\", "/");
          if (st.size <= MAX_HASH_BYTES) {
            const buf = await fsp.readFile(full);
            map.set(rel, crypto.createHash("sha1").update(buf).digest("hex"));
          } else {
            map.set(rel, `${st.size}:${st.mtimeMs}`);
          }
        } catch {}
      }
    }
  }
  await walk(root);
  return map;
}

function diffSnapshots(before, after) {
  const files = [];
  for (const [p, sig] of after) {
    if (!before.has(p)) files.push({ path: p, status: "added" });
    else if (before.get(p) !== sig) files.push({ path: p, status: "modified" });
  }
  for (const p of before.keys()) {
    if (!after.has(p)) files.push({ path: p, status: "deleted" });
  }
  return files.sort((x, y) => x.path.localeCompare(y.path));
}

// ---------- one pi process ----------
class Agent {
  constructor(side, cwd, args, onEvent) {
    this.side = side; this.cwd = cwd; this.onEvent = onEvent;
    this.pending = new Map(); this.seq = 0; this.busy = false; this.dead = false; this.err = "";
    const [cmd, pre] = piCommand();
    this.proc = spawn(cmd, [...pre, "--mode", "rpc", "--no-session", ...args], { cwd, stdio: "pipe", windowsHide: true });
    const dec = new StringDecoder("utf8");
    let buf = "";
    // Split on LF only: Node's readline also splits on U+2028/2029, which breaks Pi's protocol.
    this.proc.stdout.on("data", (d) => {
      buf += dec.write(d);
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, "");
        buf = buf.slice(i + 1);
        if (!line) continue;
        let rec;
        try { rec = JSON.parse(line); } catch { continue; }
        this.receive(rec);
      }
    });
    this.proc.stderr.on("data", (d) => { this.err = (this.err + d).slice(-3000); });
    this.proc.stdin.on("error", () => {});
    this.proc.on("error", (e) => this.exit(e.message));
    this.proc.on("close", (code) => this.exit(`Pi exited (code ${code}). ${this.err}`.trim()));
  }
  receive(rec) {
    if (rec.type === "response") {
      const p = this.pending.get(rec.id);
      if (!p) return;
      this.pending.delete(rec.id);
      rec.success ? p.resolve(rec.data) : p.reject(new Error(rec.error));
    } else this.onEvent(this, rec);
  }
  exit(message) {
    if (this.dead) return;
    this.dead = true; this.busy = false;
    for (const p of this.pending.values()) p.reject(new Error(message));
    this.pending.clear();
    if (!this.closing) this.onEvent(this, { type: "run_exit", message });
  }
  write(obj) { if (!this.dead) this.proc.stdin.write(JSON.stringify(obj) + "\n"); }
  call(type, extra = {}) {
    if (this.dead) return Promise.reject(new Error(this.err || "Pi is not running"));
    const id = `r${++this.seq}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ id, type, ...extra });
    });
  }
  close() {
    this.closing = true;
    if (this.dead) return;
    this.proc.stdin.end();
    setTimeout(() => { if (!this.dead) this.proc.kill(); }, 3000).unref();
  }
}

// ---------- one comparison session ----------
let run = null;
const clients = new Set();
function emit(rec) {
  rec.t = Date.now();
  run?.log.push(rec);
  const s = `data: ${JSON.stringify(rec)}\n\n`;
  for (const c of clients) c.write(s);
}

const KEEP = new Set(["message_update", "message_start", "message_end", "tool_execution_start", "tool_execution_end",
  "auto_retry_start", "compaction_start", "extension_ui_request", "extension_error", "run_exit"]);

function extractText(content) {
  return Array.isArray(content)
    ? content.filter((c) => c?.type === "text" && c.text).map((c) => c.text).join("\n").trim()
    : "";
}

function onAgentEvent(owner, agent, ev) {
  if (run !== owner) return; // late event from a previous session
  if (ev.type === "tool_execution_start") {
    const rawArgs = JSON.stringify(ev.args || {}).replace(/\\\\/g, "/");
    const norm = (p) => p.replaceAll("\\", "/");
    const own = owner.skills[agent.side];
    const other = owner.skills[agent.side === "a" ? "b" : "a"];
    const sameSkill = !!(own && other && norm(own).toLowerCase() === norm(other).toLowerCase());
    if (own && !owner.read[agent.side] && (rawArgs.includes(norm(own)) || (/SKILL\.md/i.test(rawArgs) && (sameSkill || !other || !rawArgs.includes(norm(other)))))) {
      owner.read[agent.side] = true;
      emit({ side: agent.side, type: "run_skill_read" });
    }
    if (!owner.leaked[agent.side]) {
      const baselineLeak = !own && ((other && rawArgs.includes(norm(other))) || /SKILL\.md/i.test(rawArgs));
      const crossLeak = !!(own && other && !sameSkill && rawArgs.includes(norm(other)));
      if (baselineLeak || crossLeak) {
        owner.leaked[agent.side] = true;
        emit({ side: agent.side, type: "run_skill_leak", path: typeof ev.args?.path === "string" ? ev.args.path : "" });
      }
    }
    if (owner.isolated && /^(write|edit)$/i.test(ev.toolName || "") && typeof ev.args?.path === "string" && ev.args.path.trim()) {
      const p = ev.args.path.trim();
      const resolved = path.resolve(agent.cwd, p.replace(/^~(?=$|[\\/])/, os.homedir()));
      if (!inside(resolved, agent.cwd) && !owner.outsideWrites[agent.side].has(p)) {
        owner.outsideWrites[agent.side].add(p);
        emit({ side: agent.side, type: "run_outside_write", path: p });
      }
    }
  }
  if (ev.type === "message_start" && ev.message?.role === "assistant") {
    owner.curMsg[agent.side] = [];
  } else if (ev.type === "message_update") {
    const u = ev.assistantMessageEvent;
    if (u?.type === "text_delta") owner.curMsg[agent.side][u.contentIndex] = (owner.curMsg[agent.side][u.contentIndex] || "") + u.delta;
    else if (u?.type === "text_end") owner.curMsg[agent.side][u.contentIndex] = u.content;
  } else if (ev.type === "message_end" && ev.message?.role === "assistant" && !ev.message.errorMessage) {
    const text = owner.curMsg[agent.side].filter(Boolean).join("\n").trim() || extractText(ev.message.content);
    if (text) owner.answers[agent.side] = text;
  }
  if (ev.type === "agent_settled") return void settle(owner, agent, ev.aborted);
  if (KEEP.has(ev.type)) emit({ ...ev, side: agent.side });
}

async function settle(owner, agent, aborted) {
  const ms = performance.now() - agent.started;
  agent.busy = false;
  let stats = null;
  try { stats = await agent.call("get_session_stats"); } catch {}
  let files = [];
  if (owner.isolated && agent.before) {
    try { files = diffSnapshots(agent.before, await snapshotDir(agent.cwd)); } catch {}
  }
  owner.lastFiles[agent.side] = files;
  if (run === owner) emit({ side: agent.side, type: "run_done", ms, aborted: !!aborted, stats, files });
}

function resolveSkill(input) {
  let dir = expand(input);
  if (path.basename(dir).toLowerCase() === "skill.md") dir = path.dirname(dir);
  if (!fs.existsSync(path.join(dir, "SKILL.md"))) throw new Error(`No SKILL.md found in ${dir}`);
  return dir;
}

async function start({ skill, baseline, workspace, model, copyWorkspace = true }) {
  if (!skill?.trim()) throw new Error("Choose a skill first.");
  const skills = { a: baseline?.trim() ? resolveSkill(baseline) : null, b: resolveSkill(skill) };
  const skillDirs = Object.values(skills).filter(Boolean);
  const src = workspace?.trim() ? expand(workspace) : null;
  if (src && !fs.statSync(src, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Folder not found: ${src}`);
  const isolated = !src || copyWorkspace !== false;
  if (src && isolated) {
    if (inside(RUNS, src)) throw new Error("The workspace contains the system temp folder. Choose a specific project folder.");
    if (skillDirs.some((d) => inside(src, d))) throw new Error("The workspace cannot be inside a skill folder.");
  }

  stop();
  const dir = path.join(RUNS, new Date().toISOString().replace(/[:.]/g, "-"));
  const me = (run = {
    log: [], agents: {}, skills, read: { a: false, b: false }, leaked: { a: false, b: false },
    outsideWrites: { a: new Set(), b: new Set() }, commands: null, dir, isolated,
    model: "", answers: { a: "", b: "" }, curMsg: { a: [], b: [] }, lastFiles: { a: [], b: [] },
    lastPrompt: "", comparing: false, cmpAgent: null, cmpCancel: null,
  });
  try {
    const cwds = {};
    for (const side of SIDES) {
      if (isolated) {
        const cwd = path.join(dir, side);
        await fsp.mkdir(cwd, { recursive: true });
        // Leave the skills out of the copies so one side cannot stumble on the other side's skill.
        if (src) await fsp.cp(src, cwd, { recursive: true, filter: (f) => !skillDirs.some((d) => inside(path.resolve(f), d)) });
        cwds[side] = cwd;
      } else {
        cwds[side] = src;
      }
    }
    if (run !== me) throw new Error("This session was replaced by a newer one.");
    const common = ["--no-skills", ...(model?.trim() ? ["--model", model.trim()] : []), ...EXTRA];
    const make = (side, args) => (me.agents[side] = new Agent(side, cwds[side], args, (a, e) => onAgentEvent(me, a, e)));
    for (const s of SIDES) make(s, skills[s] ? [...common, "--skill", skills[s]] : common);
    // Wait for both to boot so startup is not part of the measured time.
    const [stateA] = await Promise.all(SIDES.map((s) => me.agents[s].call("get_state")));
    const commands = {};
    for (const s of SIDES) {
      if (!skills[s]) continue;
      const loaded = (await me.agents[s].call("get_commands")).commands.find((c) => c.source === "skill");
      if (!loaded) throw new Error(`Pi could not load ${skills[s]}. Check name and description in its SKILL.md frontmatter.`);
      commands[s] = loaded.name;
    }
    if (!stateA.model) throw new Error("Pi has no usable model. Log in or configure an API key in Pi first.");
    me.commands = commands;
    me.model = `${stateA.model.provider}/${stateA.model.id}`;
    emit({
      type: "run_ready",
      skills: Object.fromEntries(Object.entries(commands).map(([s, n]) => [s, n.replace(/^skill:/, "")])),
      model: me.model,
      dirs: cwds,
      isolated,
    });
  } catch (e) {
    if (run === me) stop();
    throw e;
  }
}

function stop() {
  if (!run) return;
  run.cmpCancel?.(new Error("Session stopped."));
  run.cmpAgent?.close();
  for (const a of Object.values(run.agents || {})) a.close();
  run = null;
}

async function prompt({ text, force }) {
  if (!run?.commands) throw new Error("Start a session first.");
  if (!text?.trim()) throw new Error("The prompt is empty.");
  const me = run, agents = Object.values(me.agents);
  if (agents.some((a) => a.dead)) throw new Error("One side has stopped. Start a new session.");
  if (agents.some((a) => a.busy)) throw new Error("Wait for both sides to finish.");
  me.cmpCancel?.(new Error("Superseded by a new prompt."));
  me.cmpAgent?.close();
  me.cmpAgent = null;
  me.comparing = false;
  me.answers = { a: "", b: "" };
  me.curMsg = { a: [], b: [] };
  me.lastFiles = { a: [], b: [] };
  me.outsideWrites = { a: new Set(), b: new Set() };
  me.lastPrompt = text;
  if (force) for (const s of Object.keys(me.commands)) me.read[s] = true;
  if (me.isolated) {
    await Promise.all(agents.map(async (a) => { a.before = await snapshotDir(a.cwd); }));
  } else {
    for (const a of agents) a.before = null;
  }
  if (run !== me) throw new Error("This session was replaced by a newer one.");
  emit({ type: "run_prompt", text, force: !!force });
  for (const a of agents) { a.busy = true; a.started = performance.now(); }
  await Promise.all(agents.map(async (a) => {
    const message = force && me.commands[a.side] ? `/${me.commands[a.side]} ${text}` : text;
    try {
      const r = await a.call("prompt", { message });
      if (r?.disposition === "handled") await settle(me, a, false);
    } catch (e) {
      a.busy = false;
      if (run === me && !a.dead) emit({ side: a.side, type: "run_error", message: e.message });
    }
  }));
}

function parseCompareJson(raw) {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[0]);
    const arr = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 8) : null);
    const only_1 = arr(obj.only_1), only_2 = arr(obj.only_2), both = arr(obj.both);
    if (!only_1 || !only_2 || !both) return null;
    return { only_1, only_2, both };
  } catch { return null; }
}

async function compare() {
  if (!run?.commands) throw new Error("Start a session first.");
  const me = run, agents = Object.values(me.agents);
  if (agents.some((a) => a.dead)) throw new Error("One side has stopped. Start a new session.");
  if (agents.some((a) => a.busy)) throw new Error("Wait for both sides to finish.");
  if (me.comparing) throw new Error("A comparison is already running.");
  if (!me.answers.a && !me.answers.b && !me.lastFiles.a.length && !me.lastFiles.b.length) {
    throw new Error("Send a prompt and wait for both sides before comparing.");
  }

  me.comparing = true;
  emit({ type: "run_compare_start" });
  const flipped = crypto.randomInt(2) === 1;
  const first = flipped ? "b" : "a";
  const second = flipped ? "a" : "b";
  const fmtSide = (s) => {
    const parts = [];
    if (me.answers[s]) parts.push(me.answers[s].slice(0, 24000));
    if (me.lastFiles[s]?.length) parts.push("Changed files:\n" + me.lastFiles[s].map((f) => `${f.status}: ${f.path}`).join("\n"));
    return parts.join("\n\n") || "(no response)";
  };
  const cmpPrompt =
    "Compare Response 1 and Response 2 for the same prompt. " +
    "List substantive differences in findings, steps, assumptions, structure, or changed files. " +
    "Do not judge, score, or pick a winner.\n" +
    "Reply ONLY with a JSON object of this shape (concise phrases, at most 6 items per list):\n" +
    '{"only_1": ["..."], "only_2": ["..."], "both": ["..."]}\n\n' +
    `Prompt:\n${me.lastPrompt.slice(0, 4000)}\n\n` +
    `Response 1:\n${fmtSide(first)}\n\n` +
    `Response 2:\n${fmtSide(second)}`;

  let cmp = null;
  try {
    const chunks = [];
    let finalMsg = "";
    let settleDone, settleFail;
    const settled = new Promise((resolve, reject) => { settleDone = resolve; settleFail = reject; });
    me.cmpCancel = settleFail;

    const args = ["--no-skills", "--no-tools", "--no-extensions", ...(me.model ? ["--model", me.model] : []), ...EXTRA];
    cmp = new Agent("cmp", os.tmpdir(), args, (_, ev) => {
      if (ev.type === "message_update") {
        const u = ev.assistantMessageEvent;
        if (u?.type === "text_delta") chunks[u.contentIndex] = (chunks[u.contentIndex] || "") + u.delta;
        else if (u?.type === "text_end") chunks[u.contentIndex] = u.content;
      } else if (ev.type === "message_end" && ev.message?.role === "assistant") {
        if (ev.message.errorMessage) settleFail(new Error(ev.message.errorMessage));
        else finalMsg = chunks.filter(Boolean).join("\n").trim() || extractText(ev.message.content);
      } else if (ev.type === "agent_settled") {
        settleDone();
      } else if (ev.type === "run_exit") {
        settleFail(new Error(ev.message || "Comparison stopped."));
      }
    });
    me.cmpAgent = cmp;

    await cmp.call("get_state");
    const started = performance.now();
    const r = await cmp.call("prompt", { message: cmpPrompt });
    if (r?.disposition !== "handled") await settled;
    const ms = performance.now() - started;
    let stats = null;
    try { stats = await cmp.call("get_session_stats"); } catch {}

    if (run !== me) return;
    const rawText = finalMsg || chunks.filter(Boolean).join("\n").trim();
    const parsed = parseCompareJson(rawText);
    if (parsed) {
      emit({
        type: "run_compare",
        onlyA: flipped ? parsed.only_2 : parsed.only_1,
        onlyB: flipped ? parsed.only_1 : parsed.only_2,
        both: parsed.both,
        ms,
        stats,
      });
    } else {
      emit({ type: "run_compare", raw: rawText.trim() || "(empty response)", ms, stats });
    }
  } catch (e) {
    if (run === me) emit({ type: "run_compare_error", message: e.message });
    throw e;
  } finally {
    if (run === me) {
      me.comparing = false;
      me.cmpAgent = null;
      me.cmpCancel = null;
    }
    cmp?.close();
  }
}

function listSkills() {
  const found = [];
  const walk = (d, depth) => {
    if (fs.existsSync(path.join(d, "SKILL.md"))) return void found.push(d);
    if (depth > 3) return;
    let items = [];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch {}
    for (const i of items) if (i.name !== "node_modules" && (i.isDirectory() || i.isSymbolicLink())) walk(path.join(d, i.name), depth + 1);
  };
  const agentDir = process.env.PI_CODING_AGENT_DIR ? expand(process.env.PI_CODING_AGENT_DIR) : path.join(os.homedir(), ".pi", "agent");
  for (const d of [path.join(agentDir, "skills"), path.join(os.homedir(), ".agents", "skills")]) walk(d, 0);
  return [...new Set([...(config.skills || []), ...found])];
}

// ---------- HTTP ----------
const actions = {
  "/api/start": start,
  "/api/prompt": prompt,
  "/api/compare": compare,
  "/api/abort": () => Promise.all(Object.values(run?.agents || {}).filter((a) => a.busy).map((a) => a.call("abort"))),
  "/api/ui": ({ side, id, reply }) => {
    run?.agents[side]?.write({ ...reply, type: "extension_ui_response", id });
    emit({ side, type: "run_ui_answered", id });
  },
};
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
let hosts = new Set();

async function onRequest(req, res) {
  const json = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  // The agents can run shell commands, so refuse requests coming from other websites.
  if (!hosts.has(req.headers.host) || (req.headers.origin && !hosts.has(req.headers.origin.replace(/^http:\/\//, "")))) return json(403, { error: "forbidden" });
  const url = req.url.split("?")[0];
  if (req.method === "GET" && url === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(await fsp.readFile(PAGE));
  }
  if (req.method === "GET" && url === "/api/skills") return json(200, listSkills());
  if (req.method === "GET" && url === "/api/defaults") return json(200, config.defaults || {});
  if (req.method === "GET" && url === "/api/file") {
    try {
      const q = new URL(req.url, "http://127.0.0.1").searchParams;
      const side = q.get("side"), rel = q.get("path") || "";
      if (!SIDES.includes(side) || !rel || !run?.agents?.[side]) return json(400, { error: "invalid file request" });
      const baseDir = run.agents[side].cwd;
      const full = path.resolve(baseDir, rel);
      if (!inside(full, baseDir)) return json(403, { error: "forbidden" });
      const lst = await fsp.lstat(full).catch(() => null);
      if (!lst?.isFile()) return json(404, { error: "not found" });
      try {
        const [realBase, realFull] = await Promise.all([fsp.realpath(baseDir), fsp.realpath(full)]);
        if (!inside(realFull, realBase)) return json(403, { error: "forbidden" });
      } catch (e) {
        if (e.code !== "EPERM") return json(403, { error: "forbidden" });
      }
      if (lst.size > 5 * 1024 * 1024) return json(413, { error: "file too large" });
      const ext = path.extname(full).toLowerCase();
      const headers = {
        "content-type": MIME[ext] || "text/plain; charset=utf-8",
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      };
      if (ext === ".html" || ext === ".htm" || ext === ".svg") {
        headers["content-security-policy"] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:;";
      }
      res.writeHead(200, headers);
      return res.end(await fsp.readFile(full));
    } catch (e) {
      return json(500, { error: e.message });
    }
  }
  if (req.method === "GET" && url === "/api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(`data: ${JSON.stringify({ type: "run_replay", log: run?.log || [] })}\n\n`);
    clients.add(res);
    return req.on("close", () => clients.delete(res));
  }
  if (req.method === "POST" && actions[url]) {
    if (!/^application\/json/.test(req.headers["content-type"] || "")) return json(415, { error: "json only" });
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const c of req) body += c;
      await actions[url](JSON.parse(body || "{}"));
      return json(200, { ok: true });
    } catch (e) { return json(400, { error: e.message }); }
  }
  json(404, { error: "not found" });
}

const listen = (server, port) => new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, "127.0.0.1", () => { server.off("error", reject); resolve(); });
});

/**
 * Start the web app. One instance per process.
 * pi: [command, leadingArgs] to launch Pi. skills: extra skill folders to suggest.
 * defaults: { skill, base, ws, model } to prefill the form.
 */
export async function open({ port, pi, skills, defaults } = {}) {
  config = { pi, skills, defaults };
  const server = http.createServer(onRequest);
  try {
    await listen(server, port ?? DEFAULT_PORT);
  } catch (e) {
    if (port !== undefined || e.code !== "EADDRINUSE") throw e;
    await listen(server, 0); // default port taken: use any free one
  }
  const actual = server.address().port;
  hosts = new Set([`localhost:${actual}`, `127.0.0.1:${actual}`]);
  return {
    url: `http://localhost:${actual}`,
    update(next) { config = { ...config, ...next }; },
    close() {
      stop();
      for (const c of clients) c.end();
      server.close();
      server.closeAllConnections();
    },
  };
}
