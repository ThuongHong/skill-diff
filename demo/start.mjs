import { fileURLToPath } from "node:url";
process.env.PI_BIN = fileURLToPath(new URL("./fake-pi.mjs", import.meta.url));
console.log("Demo mode: replies and numbers are scripted, no model is called.");
console.log("Skill folder to try: " + fileURLToPath(new URL("../examples/code-review", import.meta.url)));
console.log("Try prompt: Review src/queue.ts and src/parser.ts for bugs");
await import("../bin/skill-diff.mjs");
