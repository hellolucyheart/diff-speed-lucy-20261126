# diff-speed-lucy-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/hellolucyheart/diff-speed-lucy-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/hellolucyheart/diff-speed-lucy-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Sakura Diff is a fast drop-in replacement for makefun-diff 1.0.0, make.fun's own line diff. Its `run(input)` returns exactly the patch makefun-diff returns for `{ old, new }` — same lines, same Myers edit script with the same tie-breaks, same hunks — in a fraction of the CPU time. Where the reference walks its search with a linked list of path objects per diagonal and step, Sakura Diff interns each text's lines to small integers once, then runs the same search over typed arrays: one row of furthest reaches per edit count plus one choice byte per cell, walking the recorded choices back to recover the very path the reference's rules select. No dependencies, no state between cases.

Verified locally against the reference on the kit's practice set (all 4 cases byte-identical) and on 30,000+ randomized pairs, and timed at roughly 2–3× the reference's speed on the practice set.

## Run it

```sh
node main.ts
```

That is the harness driver: it reads every case from `/input/cases.json` and writes `/output/answers.json`. Outside the sandbox, point it elsewhere with `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR`:

```sh
MAKEFUN_INPUT_DIR=./cases MAKEFUN_OUTPUT_DIR=./out node main.ts
```

Node 22, nothing to install. To call the diff directly:

```js
import { run } from './solve.js';
const patch = run({ old: 'a\nb\n', new: 'a\nc\n' });
```

## What is inside

- `solve.js` — the diff itself: line interning, prefix/suffix trim, the typed-array Myers search and the patch writer.
- `main.ts` — the harness driver described above.
- `LICENSE` — MIT.

---

<sub>Entered on [make.fun](https://make.fun/?ref=68wvraae&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
