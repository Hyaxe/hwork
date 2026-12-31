# Subagents and other chats

A chat can put other models to work. Ask for it in plain words, for example "ask Claude to review this and Codex to write the tests". The model calls the tools below, and each subagent runs in a chat of its own on any installed provider.

## What you see

- The timeline shows one row per subagent with its provider, model and live state. Select it to open its chat. The path at the top leads back.
- Running subagents also stay above the composer, where each one can be stopped.
- Subagents have no row in the thread list. Their chat shows how many are running, and **Needs you** when one waits for an approval. Answer it in the subagent's chat.
- When every running subagent has ended and the chat is idle, their reports start a new turn. That turn shows who reported instead of a user message.
- Stop on the main chat also stops its subagents. Archiving a chat archives them with it.

## Rules

- A subagent never has broader access than the chat that started it: `plan < ask < edits < full`. A planning chat starts planning subagents only.
- Server and database permissions are not inherited. A subagent asks for its own.
- Subagents cannot start subagents. Up to 8 run at once per chat.
- They share the project folder. With `isolation: "worktree"` a subagent gets a new branch `hwork/…` and a folder next to the project, from the last commit, so uncommitted changes are not there. The chat asks before creating it unless it has full access. Review, merge and remove it from [Changes](git.md).
- Every subagent is a real provider session and uses that provider's limits.

## Tools

`electron/agent/orchestration.cjs` defines them and `electron/orchestrator.cjs` runs them. They join the resource tools on the per-turn MCP server, only for foreground turns of chats that are not subagents.

| tool | arguments |
| --- | --- |
| `list_agents` | none. Installed providers with models and efforts |
| `delegate_task` | `task`, `title?`, `provider?`, `model?`, `effort?`, `access?`, `isolation?`. Returns the task ID at once |
| `task_status` | `task?`, `wait?` up to 45 seconds. A report read here is not sent again as a message |
| `task_send` | `task`, `message`. Follow-up with the context kept |
| `task_cancel` | `task` |
| `list_chats`, `read_chat` | `query?` and `chat` |
| `send_to_chat`, `create_chat` | `chat`, `message` and `message`, `title?`, `provider?`, `model?`, `effort?`. Not available while planning. A chat with broader access is refused |

Without `provider` or `model` a subagent uses those of its chat. `model` alone looks for a provider that lists it. An unlisted model needs its provider named.

Table `subagents` keeps the owner, delivery state, worktree folder and branch. `report_turns` marks the turns that reports started. A subagent cut off by closing hwork goes on when hwork opens again and then reports. One that cannot go on is reported after the next turn of its chat.

## Verification

`tests/orchestration.test.mjs` covers delegation, access limits, delivery, follow-ups, failures, stops, worktrees and the planning relay with synthetic providers over the real tool server. In the demo, send a message with the word **subagents**. No signed-in CLI has used these tools yet.

The tool shapes follow H3 Code's orchestrator under its [MIT license](../H3-LICENSE.txt).
