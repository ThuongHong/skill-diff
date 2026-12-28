# SkillDiff

**Stop guessing whether an AI skill actually helps.** Send one prompt to two [Pi](https://pi.dev) agents side by side — one with your skill, one without — and see what actually changes in reviews, plans, diagrams, or code.

![Side-by-side diagram-design comparison without and with a skill, showing changed files and the What changed? summary](docs/screenshot.png)

![Side-by-side comparison of the generated architecture.html files without and with a skill](docs/screenshot-preview.png)

*Screenshots from demo mode. Replies and numbers are scripted.*

## Why we need this

- **Most `SKILL.md` files are shipped on vibes.** You tweak instructions, run one prompt, and hope it improved — without seeing what the baseline agent would have done on its own.
- **Agents silently skip skills.** Sometimes a skill never triggers at all. Without checking tool calls, you credit (or blame) a skill the model never even read.
- **Text diffs miss the point.** Two architecture plans or code reviews rarely share exact phrasing, and automated grading rubrics add bias and setup overhead when you just want fast visual feedback.
- **Hidden cost & latency tradeoffs.** A skill might improve structure while doubling token spend and latency. Seeing both side by side makes the tradeoff obvious immediately.

## What SkillDiff does

- **Live side-by-side runs:** Stream both agents in parallel from the exact same prompt, workspace, and model.
- **Skill-read & isolation checks:** Know immediately if an agent read `SKILL.md` (and toggle **Force skill** to test `/skill:name` directly), plus warnings if the baseline leaks a skill (e.g. via `SYSTEM.md` / `AGENTS.md`) or writes outside its isolated workspace.
- **Full trace or Final answer:** Inspect every thinking step and tool call, or switch to **Final answer** to compare the clean results plus any **Changed files** (`+`, `M`, `-`).
- **Blind "What changed?" summary:** On-demand comparison of both outputs and changed files (`Only with skill`, `Only without`, `Both`) in randomized order with no score or winner, and tokens tracked separately.
- **Zero dependencies:** Pure Node.js (`>=20`) HTTP/SSE server and single-file vanilla UI — no build step, no framework bloat.

## Try it in 10 seconds

No Pi installation or API key needed:

```bash
git clone https://github.com/ThuongHong/skill-diff
cd skill-diff
npm run demo
```

Open http://localhost:4317, paste the `examples/diagram-design` folder printed in the terminal, click **New session**, and send:

```text
Draw an architecture diagram of SkillDiff and save it to architecture.html
```

Switch between **Full trace** and **Final answer**, or click **What changed?** to summarize the difference.

To run against your real Pi setup, use `npm start`.

## Install in Pi

```bash
pi install git:github.com/ThuongHong/skill-diff
```

Then inside Pi:

```text
/skill-diff                      open the app for the current project
/skill-diff diagram-design       test one skill against no skill
/skill-diff review-v2 review-v1  test one skill against another
```

The app opens in your browser with the skill, project, and model prefilled, and closes automatically when the Pi session ends.

## How it works

| Side | Command |
|---|---|
| No skill | `pi --mode rpc --no-session --no-skills` |
| With skill | `pi --mode rpc --no-session --no-skills --skill <path>` |

- By default (**Copy** checked), each side runs in its own isolated copy of the workspace with the skills under test filtered out. Uncheck **Copy** for large repos or read-only review/planning tasks.
- Timing starts when the prompt is sent and stops at Pi's `agent_settled` event (startup is excluded).
- Token counts come from Pi's `get_session_stats` (including cache).
- **What changed?** spawns a separate tool-free Pi process (`--no-skills --no-tools --no-extensions`) with `Response 1` and `Response 2` placed in random order.
- Bound strictly to `127.0.0.1` with `Host` and `Origin` validation.

## Related tools

- [Promptfoo](https://www.promptfoo.dev/) and [Inspect AI](https://inspect.aisi.org.uk/) focus on automated eval suites, assertions, and scored benchmarks across many test cases.
- [Anthropic's skill-creator](https://github.com/anthropics/skills/tree/main/skills/skill-creator) includes automated grading rubrics for iterating on skills.
- **SkillDiff** takes the opposite angle: a zero-dependency live workbench for Pi where you watch both agents work, compare their final answers and changed files side by side, and inspect differences directly without automated scores.

## Configuration

| Variable | Meaning |
|---|---|
| `PI_BIN` | Path to a Pi executable or its `cli.js`. `/skill-diff` reuses the running Pi unless set |
| `PI_ARGS` | Extra arguments passed to both sides (e.g. `--approve`). Values cannot contain spaces |
| `PORT` | Port for `npm start` and `npm run demo` (default `4317`, or any free port if busy) |

## Limits

- A workspace copy is not a sandbox — agents can still execute commands on your machine.
- With **Copy** checked, the workspace is copied twice under your OS temp folder (`skill-diff/`).
- One run is noisy; repeat prompts before drawing conclusions.

## Tests

```bash
npm test          # scripted agent, no Pi needed (12 tests)

npm install --no-save @earendil-works/pi-coding-agent
npm run test:pi   # real Pi with a local mock model, no API key needed
```

## License

Released under the [MIT License](LICENSE) © 2026 Luu Thuong Hong.
