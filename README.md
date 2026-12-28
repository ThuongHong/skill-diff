# SkillDiff

See what a skill changes in reviews, plans, or code. Send one prompt to two [Pi](https://pi.dev) agents, one with your skill and one without, and watch them work side by side.

![Side-by-side code review comparison without and with a skill, with the What changed? summary panel below](docs/screenshot.png)

*Screenshot from demo mode. Replies and numbers are scripted.*

## Install in Pi

```bash
pi install git:github.com/ThuongHong/skill-diff
```

Then, inside Pi:

```text
/skill-diff                      open the app for the current project
/skill-diff code-review          test one skill against no skill
/skill-diff review-v2 review-v1  test one skill against another
```

Use a skill name that Pi already knows, or a path to a skill folder without spaces. The app opens in your browser with the skill, project and model filled in. It closes when the Pi session ends.

## Try it without Pi or an API key

Needs Node 20 or newer. There are no packages to install.

```bash
git clone https://github.com/ThuongHong/skill-diff
cd skill-diff
npm run demo
```

Open http://localhost:4317, paste the `examples/code-review` folder printed in the terminal, start a session, and ask:

```text
Review src/queue.ts and src/parser.ts for bugs
```

Then switch between **Full trace** and **Final answer**, or click **What changed?** to see a structured summary of what each side caught.

To run the app on its own with your real Pi setup, use `npm start`.

## What you can see

- **Full trace** and **Final answer** view modes: inspect every thinking block and tool call live, or hide them to read both final answers side by side along with any files each side changed
- **What changed?**: on-demand comparison of both final answers and changed files (`Only with skill`, `Only without`, `Both`), run in a separate blind call (randomized response order, no grading or winner, tokens counted separately)
- Time, tokens (input, output, cache), tool calls and cost for each side
- Whether the agent actually read the skill. If it did not, the comparison says so
- Two versions of a skill against each other: fill in **Compare against**

## How it works

| Side | Command |
|---|---|
| No skill | `pi --mode rpc --no-session --no-skills` |
| With skill | `pi --mode rpc --no-session --no-skills --skill <path>` |

- By default, each side gets its own copy of the workspace, with the skills under test left out. Uncheck **Copy** next to **Workspace** for large repos or read-only review and planning tasks.
- The clock starts when the prompt is sent and stops at Pi's `agent_settled` event. Startup is not counted.
- Token counts come from Pi's `get_session_stats`. The total includes cache.
- **What changed?** spawns a separate tool-free Pi call (`--no-skills --no-tools --no-extensions`) using the same model, with the two responses placed in random order.

## Configuration

| Variable | Meaning |
|---|---|
| `PI_BIN` | Path to a Pi executable or its `cli.js`. `/skill-diff` uses the Pi you are running unless this is set |
| `PI_ARGS` | Extra arguments for both sides, such as `--approve`. Values cannot contain spaces |
| `PORT` | Port for `npm start` and `npm run demo`. By default 4317, or a free port if that is taken |

## Related tools

- [Promptfoo](https://www.promptfoo.dev/) and [Inspect AI](https://inspect.aisi.org.uk/) focus on automated eval suites, assertions, and scored benchmarks across many test cases.
- [Anthropic's skill-creator](https://github.com/anthropics/skills/tree/main/skills/skill-creator) includes automated grading rubrics for skill iterations.
- **SkillDiff** takes the opposite angle: a zero-dependency live workbench for Pi where you watch both agents work, compare their final answers and changed files side by side, and inspect differences directly without automated scores.

## Limits

- A workspace copy is not a sandbox. Agents can still run commands on your machine.
- When **Copy** is checked, the whole workspace is copied twice, including `node_modules`. Copies stay in the system temp folder under `skill-diff/`.
- It does not grade answers, and one run is noisy. Repeat a prompt before drawing conclusions.

## Tests

```bash
npm test          # scripted agent, no Pi needed

npm install --no-save @earendil-works/pi-coding-agent
npm run test:pi   # real Pi with a local mock model, no API key needed
```

## License

MIT
