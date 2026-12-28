// Pi extension: /skill-diff [skill] [other skill] opens SkillDiff for the current project.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { open } from "../src/server.mjs";

function openBrowser(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : ["xdg-open", [url]];
  const child = spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true });
  child.on("error", () => {}); // no browser here; the URL is shown anyway
  child.unref();
}

// Launch the same Pi that is running now, custom builds included.
function currentPi() {
  const script = process.argv[1];
  const virtual = !script || /^\/\$bunfs\/|^[a-z]:\\~bun\\/i.test(script);
  return !virtual && /\.[cm]?[jt]s$|[\\/]pi$/.test(script) && fs.existsSync(script)
    ? [process.execPath, [fs.realpathSync(script)]]
    : [process.execPath, []];
}

export default function (pi) {
  let app = null;
  const skills = () => new Map(pi.getCommands().filter((c) => c.source === "skill")
    .map((c) => [c.name.replace(/^skill:/, ""), path.dirname(c.sourceInfo.path)]));

  pi.registerCommand("skill-diff", {
    description: "Compare an agent with and without a skill, side by side",
    getArgumentCompletions: (prefix) => {
      const items = [...skills().keys()].filter((n) => n.startsWith(prefix)).map((n) => ({ value: n, label: n }));
      return items.length ? items : null;
    },
    handler: async (args, ctx) => {
      if (!ctx.hasUI) throw new Error("/skill-diff needs an interactive or RPC session.");
      const known = skills();
      const pick = (s) => (s ? known.get(s) ?? path.resolve(ctx.cwd, s.replace(/^~(?=$|[\\/])/, os.homedir())) : undefined);
      const [skill, base] = args.trim().split(/\s+/);
      const next = {
        pi: process.env.PI_BIN ? undefined : currentPi(),
        skills: [...known.values()],
        defaults: {
          skill: pick(skill),
          base: skill ? pick(base) ?? "" : undefined,
          // Never prefill the home folder: a session copies the whole workspace.
          ws: path.resolve(ctx.cwd) === os.homedir() ? "" : ctx.cwd,
          model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "",
        },
      };
      if (app) app.update(next);
      else app = await open(next);
      ctx.ui.notify(`SkillDiff: ${app.url}`, "info");
      if (ctx.mode === "tui") openBrowser(app.url);
    },
  });

  pi.on("session_shutdown", () => { app?.close(); app = null; });
}
