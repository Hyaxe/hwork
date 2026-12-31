# Evals

`scripts/eval.mjs` gives short tasks to the installed CLIs through the real workspace and grades what they leave behind. It answers whether a change to a prompt, a tool or the context helps. It is not part of `npm test`, because it uses the signed-in accounts of this computer and their quota.

```sh
node scripts/eval.mjs                       # lists the cases, spends nothing
node scripts/eval.mjs --spend --case plan-then-go --model claude-sonnet-5-6 --effort low --budget 0.5
node scripts/eval.mjs --spend --samples 3 --budget 5 --out artifacts/eval/now.json
```

- `--arm <folder>` runs the code of another checkout, to compare a change with what was there before: `git worktree add --detach artifacts/eval/base <commit>`. It finds the dependencies of this repository.
- `--budget` is in US dollars. A run stops before a sample that could go over it, judging by the dearest one so far. Claude reports its price. For the others hwork counts every token at 5 dollars per million, which is meant to be too high.
- `--provider` takes the index of the provider, 1 for Claude and 0 for Codex. Compare runs only with the same provider, model and effort.

Each sample has its own profile and Git repository in a temporary folder that is deleted at the end. Commands run only when they read or run the tests of the sample, and every other request is declined. The CLIs still load the user's own global instructions and MCP servers, so results differ between computers.

## Cases

`evals/cases.mjs` has the files, the messages and a grader for each case. A grader looks at files, commands and links, not at style. Every case that asks for something new needs a control that fails when the model does too much. `tests/eval.test.mjs` checks the graders with right and wrong answers from a scripted provider, at no cost. Add both there with a new case, and run it on the code before the change, where it should fail.

One sample says little. Use at least three before trusting a difference, and do not claim to be better than another product without running the same tasks there.

## Results

Claude Sonnet 5.6 with low effort, one sample per case, 2026-12-31. `provider-switch` goes on with the default model of Codex.

A second sample of `plan-then-go`, `provider-switch` and `plan-then-other` with the finished code passed too.

Telling every model to link files took `file-link` from 0 of 2 samples to 3 of 3.

| Case            | Before the handoff | With it |
| --------------- | ------------------ | ------- |
| plan-then-go    | fails              | passes  |
| provider-switch | fails              | passes  |
| file-link       | fails              | fails   |
| failing-tests   | passes             | passes  |
| plan-then-other | passes             | passes  |

With **Also after visible changes**, `visual-fix` passed 2 of 2 and showed the page after the last edit. Its control `no-visual-change` first took a needless picture. After the description of the tool said that a picture proves nothing about logic, it passed 2 of 2.
