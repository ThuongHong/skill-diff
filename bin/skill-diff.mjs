#!/usr/bin/env node
import { open } from "../src/server.mjs";

const app = await open({ port: process.env.PORT ? Number(process.env.PORT) : undefined });
console.log(`SkillDiff: ${app.url}`);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { app.close(); setTimeout(() => process.exit(0), 300); });
