import { fileURLToPath } from "node:url";
process.env.PI_BIN = fileURLToPath(new URL("./fake-pi.mjs", import.meta.url));
console.log("Demo mode: replies and numbers are scripted, no model is called.");
console.log("Skill folder to try: " + fileURLToPath(new URL("../examples/diagram-design", import.meta.url)));
console.log("Try prompt: Draw an architecture diagram of SkillDiff and save it to architecture.html");
await import("../bin/skill-diff.mjs");
