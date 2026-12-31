# Provider sessions

The Node runtime launches a trusted local CLI in the selected project or scratch directory. The browser and Electron share the same running turns. Real turns can incur charges, run commands and change files. Demo sessions use a scripted provider and synthetic data.

## Setup

| Provider    | Install                                                           | Sign in                                     |
| ----------- | ----------------------------------------------------------------- | ------------------------------------------- |
| Codex       | `npm install -g @openai/codex`                                    | `codex login`                               |
| Claude Code | `npm install -g @anthropic-ai/claude-code`                        | `claude auth login`                         |
| OpenCode    | `npm install -g @opencode/cli`                                    | `opencode auth login`                       |
| Grok        | `npm install -g @xai-official/grok`                               | `grok login` or an existing CLI environment |
| Fx          | Vercel fx CLI from fx.sh                                          | `fx login`                                  |
| Antigravity | Antigravity CLI (`agy.exe` on Windows)                            | `agy acp --login` with the same Gemini home |
| Kiro        | Kiro CLI with V3                                                  | `kiro-cli login`                            |
| Pi          | `npm install -g --ignore-scripts @earendil-works/pi-coding-agent` | Use /login inside Pi                        |
| ACP agents  | Install the local executable separately                           | Use the agent's own CLI                     |

Choose the executable in Providers. A profile can have a name and a default model. You can save up to 16 presets per provider. Saving a copy leaves the previous preset active until you switch. Changing the active executable, model, preset or enabled state requires finishing outstanding turns, invalidates native bindings and pauses the provider's schedules. Account credentials remain with the CLI.

The catalog runs only `--version` and reads local model metadata from Codex's `models_cache.json` or OpenCode's `models.json` when present. Refresh repeats detection. The catalog exposes a default model from the active preset, the CLI's local settings or a Codex catalog default where available. Claude aliases and known IDs, plus fallback entries for all three drivers, work without a local model cache. Availability depends on the account. Sign-in hints use credential-file existence and environment variable presence. An unknown state means the catalog could not verify an authenticated account offline. Demo reports ready. No catalog request performs inference or contacts an account service.

### Updates

hwork looks for new versions of the installed providers when a window opens and once an hour while one is visible. **Settings, Providers** shows the version that can be installed, with **Update** on each row and **Update all** when there are several. The status bar shows it too, and a message mentions each version once. Nothing is installed until you select it. Turn off **Check for updates** to stop the hourly check. **Check again** then finds installed tools only.

`electron/providers/updates.cjs` finds out how the active executable was installed and uses that same installer:

| Install                                                                            | Version from                                              | Update                                                  |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| Global npm package of Codex, Claude, OpenCode, Grok or Pi                          | `npm outdated`, with your registry, proxy and minimum age | `npm install -g --prefix <its folder> <package>@latest` |
| Bun or Vite+ global package                                                        | npm registry                                              | `bun install -g` or `vp install -g`                     |
| Native Claude                                                                      | download page of its `latest` or `stable` channel         | `claude update`                                         |
| Standalone Codex                                                                   | its release channel                                       | `codex update`                                          |
| Native Grok and Fx                                                                 | npm registry and the Fx release page                      | `grok update`, `fx upgrade`                             |
| WinGet, Chocolatey, OpenCode's own installer, project packages and other locations | npm registry or the pages above                           | by hand, with the command when it is known              |

Antigravity, Kiro and the ACP agents have no version check. The commands run without a shell and never with administrator rights.

Windows cannot replace a program that is running. An update therefore waits until the replies of that provider end, closes its idle sessions and holds new replies until it finishes. The thread says so. You can cancel while it waits, but not once the installer started, because stopping it could leave the CLI half replaced. Two installers never run at once. Afterwards hwork reads the version again and reports a failure if it did not change. If another program keeps the CLI open, close it and try again.

### Local agents and model choices

Settings lists installed providers first. Expand a missing row for setup. The composer searches installed providers only. Windows discovery checks PATH, local and npm folders, including the Grok and Pi npm package entry points. Missing executables and unsupported adapters do not start a process. A version response only confirms that the executable responds. Model suggestions are offline examples from H3. Use the preset model field for another ID. After a session starts, refresh Settings to see model IDs and effort choices advertised by that ACP agent. This metadata stays in memory per executable and preset.

Copilot (`copilot`), Devin (`devin`), Droid (`droid`), Kimi (`kimi`) and OMP (`omp`) use the shared ACP adapter. Use **ACP Registry** for another trusted executable. Edit the active configuration, choose the executable and match the installed release's registry arguments. Supported choices are `acp`, `--acp`, `--acp --stdio` and no arguments. hwork does not download a registry, install packages, run shell wrappers or infer flags. Agents requiring other launch forms, client file or terminal methods, or vendor-specific authentication and elicitation extensions have limited or no functionality. In particular, Devin commands requiring client terminals cannot run.

Cursor and Muse appear in Settings as unavailable. H3 uses `@cursor/sdk` with its credential store and `@muse-code/sdk` for MSP respectively. Neither integration is bundled here. A CLI executable alone cannot enable these adapters.

## Access

The default is **Ask**. Thread configuration persists provider, model, effort and access and becomes the default for future threads. A separate defaults action can change future threads alone.

| Mode  | Codex sandbox and policy             | Claude mode       | OpenCode                                   |
| ----- | ------------------------------------ | ----------------- | ------------------------------------------ |
| Plan  | read-only, never approve escalation  | plan              | plan agent when available, read tools only |
| Ask   | read-only, untrusted commands prompt | default           | read tools allowed, others ask             |
| Edits | workspace-write, on-request          | acceptEdits       | read and edit allowed, others ask          |
| Full  | danger-full-access, never prompt     | bypassPermissions | allow all                                  |

These are requests to the CLI. Local configuration, installed plugins, managed rules and the operating system can affect behavior. Full permits destructive actions. Tasks use Plan. Supported transports receive a session-local hwork MCP configuration. The loopback relay forwards requests only while a turn has a valid endpoint. It closes that endpoint on success, failure, interruption or shutdown. Plan blocks hwork write tools. Other modes still require explicit thread grants or a resource approval. Project links only aid discovery.

### Additional drivers

The new ACP adapters use JSON-RPC over stdio. They send images and HTTP MCP configuration only when advertised, collect reported prompt usage and context updates, and resume via session/load or session/resume where supported. A missing resume capability requires a fresh session after process exit. They forward one-time permission requests in Ask, allow one-time edit requests in Edits and allow one-time requests in Full. Plan requires an advertised plan mode and declines permission requests. If unavailable, the turn or scheduled task fails before sending the prompt. Local agent policies can still affect actions that bypass permission requests. There are no additional quota probes.

| Driver           | Launch and model selection                                                                                                                            | Access and limits                                                                                                                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grok             | `grok --permission-mode default agent stdio` with cached token or xAI key auth. Model config and thought level or legacy set_model effort metadata.   | Full uses `grok agent --always-approve stdio`. Cancel includes the Ctrl+C trigger.                                                                                                                                  |
| Fx               | `fx acp` with model, optional `backend:model` and effort.                                                                                             | Explicitly writes ask or full-access after start or load.                                                                                                                                                           |
| Antigravity      | `agy acp --gemini-dir <Gemini home> --app-data-dir antigravity-acp` with personal OAuth. Prefers session/resume. Model and advertised thinking level. | Uses default mode with client approvals. Sign in separately. No managed installation, API-key flow or browser callback.                                                                                             |
| Kiro             | `kiro-cli acp --agent-engine=v3 --auth-method=cli` with model and effortLevel.                                                                        | Supervised unless Full sets autopilot on.                                                                                                                                                                           |
| Pi               | `pi --mode rpc` with provider/model, thinking level, images, usage and resume by confirmed session file.                                              | Plan disables tools and extensions. Other modes require the bundled permission extension and use a session-local resource bridge. Supports confirm prompts, abort and text steering. Requires agent_settled events. |
| Local ACP agents | Model, effort, images, resume and usage depend on the agent's advertised options and events.                                                          | Standard ACP permission handling only. No client terminal or filesystem execution.                                                                                                                                  |

## Working with a turn

- A new message during a foreground reply enters the thread queue. Successful completion runs the next queued message. Stop or failure leaves pending messages available for review. Editing a queued message restores its text and pending images. If the combined image limits would be exceeded, the message stays queued.
- Codex and Pi can steer the running turn. Successful steering inserts a user item in the timeline. Other drivers and messages with images use the queue.
- Approval and question cards use a single pending request shared by all clients. Responding closes it everywhere. Stop cancels the provider and closes pending requests.
- hwork stores turn metadata, usage, bounded command output, edits, tool items and [sent images](attachments.md) in the profile SQLite database. Streaming updates are pushed as items and text deltas. Dirty items are checkpointed every half second and flushed at completion.
- A finished reply ends with **From before the last edit** when a test, build, lint or type check, or a [picture of a page](attachments.md#pictures-of-local-pages), last ran before the last edit of that reply. hwork works it out from the times it recorded, not from what the model says. It knows common commands only, ignores edits of Markdown and reStructuredText files, and does not see files that a shell command, a subagent or you change.
- Native session IDs are scoped to the thread, folder, provider, CLI home and preset. Codex, Claude and OpenCode go on with the same session under another model or access mode, in a new process that receives both again. Going back to the default model of the CLI starts a new session, because the old one keeps its model. The other providers have one session per model and write mode, since nobody has confirmed that they apply both to a session that goes on. A session can remain open for five idle minutes. After an interruption, the next message resumes the verified native ID when available.
- `electron/handoff.cjs` gives a session the turns it has not seen: the whole chat for a new session, and what other sessions answered for one that is used again. This covers a change of access, model, preset or provider, a fork and an imported chat. The text goes before the new message, up to 48,000 characters: the first request, then the latest turns with the files they edited and the commands they ran with their exit codes. Reasoning, command output and attached images stay out. Stopped and failed replies go along with their outcome. The turn shows how many messages were sent and to which provider, because another provider then receives them.
- **Start a fresh session** leaves everything said before it out of later sessions of that chat.
- A foreground reply cut off by closing hwork, a crash or a Windows shutdown goes on by itself when a window opens again, with the settings of its thread. hwork starts a new turn in the same native session, repeats the original request and asks the model to check the current state first. Subagents go on too. Replies you stopped, failures while hwork stayed open, background tasks and archived threads do not. After five resumed turns in a row the thread waits for a message. The new turn uses the provider's quota.
- Forgetting a session disconnects its local binding. CLI transcripts may remain. A change of account in the same CLI home cannot be detected reliably. Use a new thread after changing accounts.
- Forks copy completed foreground content and items through the selected reply. Usage and grants stay with the original. Native session IDs are never copied, so the first message of a fork takes the copied turns along.

## Instructions

`electron/agent/instructions.cjs` composes one text per chat: that replies are Markdown, how to link files and show media, the format of charts, that a check counts only if it was made, and, when the chat has the tools, the server or desktop beside it, resources and subagents. It names no tool that the chat lacks, and what a tool is for stays in its own description. Access, sandboxes and approvals are enforced in code, never by this text. **View instructions** in the thread menu shows it.

| Provider             | How it is told                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex                | `developerInstructions` when a thread starts and resumes. Codex applies a changed text after it compacts. The access goes with the message.       |
| Claude               | `--append-system-prompt`. Claude Code keeps the text a session began with until it compacts.                                                      |
| OpenCode             | Instructions of the hwork tool server, which it adds to its system prompt.                                                                        |
| Other ACP agents, Pi | Ahead of the first message of each process. ACP agents hear it again when the context they report shrinks by 40%, which is taken as a compaction. |
| Cursor, Muse         | Not supported.                                                                                                                                    |

The examiner of a quiz gets none, because only hwork reads its answer. Claude Code searches for most tools when it needs them. `delegate_task` and `capture_page` are marked to be there from the start.

## Drivers and verification

Codex uses app-server JSON-RPC over stdio. Claude uses bidirectional stream-json with stdio permission control and environment expansion for MCP headers. OpenCode uses ACP over stdio with HTTP MCP entries, permission requests and session load. No global CLI configuration files are written. The older one-shot runner remains for compatibility with isolated tests and injected adapters.

The new adapters have only been exercised with synthetic CLIs. Registry tests use a shared protocol fixture. They do not establish compatibility with a particular vendor release.

Run `node --test --test-concurrency=4 tests/provider-expansion.test.mjs tests/provider-wire.test.mjs tests/provider-engine.test.mjs tests/attachments.test.mjs tests/workspace.test.mjs`. The synthetic child processes exchange two turns per driver. The workspace tests exercise queueing, steering, scoped responses, recovery, metadata, attachments and endpoint cleanup. Demo keywords include `approval`, `question`, `chart`, `review`, `resource`, `edit`, `file link` and `fail`. Demo usage bars, model selections, token counts, timings, commands and edits are synthetic. It does not contact providers.

Live authentication, model availability, actual permission enforcement, MCP negotiation, image interpretation, accounting accuracy and native resume across CLI releases require separate account-backed verification. The current tests use no provider accounts. The optional legacy Codex loopback test exercises the older exec transport. `HWORK_TEST_CLI_LOCAL=1 node --test tests/cli-local.test.mjs` runs the installed Codex, Claude and OpenCode with a disposable home against a model inside the test, and checks that history, access and model are right after each change.

H3 Code's MIT-licensed effect-codex-app-server schemas, provider adapters, orchestration adapters and provider-opencode permission mapping informed the wire formats and policy mapping. See the [H3 license](../H3-LICENSE.txt). The update detection adapts its maintenance resolver and runner. The additional adapters and Pi extension adapt H3 Code?s ACP, Antigravity and Pi launch and permission logic. The marks come from H3 mobile assets, including the shared bot mark for registry agents. The runtime has no dependency on the reference checkout.

## Thread titles

The first line of the first message is the title until the model writes one. `electron/titles.cjs` sends that message, up to 8,000 characters, to a small model of the provider the thread already uses: `gpt-6-luna` for Codex and `haiku` for Claude. If it is not available, it tries the thread's own model once. The run has no tools, hooks, MCP servers or saved session and starts in the scratch folder. It counts against the provider's limits but not in the Usage report. A manual rename always wins. If the run fails, the first line stays. Other providers keep the first line. Turn it off in **Settings, General**.

The prompt is adapted from H3 Code under its MIT license.
