# Runtime protocol

One local Node runtime owns all state. The browser and the Electron window are equal clients of it: same URL, same socket, same features. Nothing in the UI may depend on Electron APIs, except window chrome.

    browser tab ─┐
                 ├─ http + ws on 127.0.0.1 ── runtime ── threads, providers, servers, databases, git, files, terminal
    Electron ────┘

## Transport

- `server/runtime.cjs` exports `createRuntime({ root, demo, ui })` returning `{ call(module, action, payload), subscribe(listener), mount(req, res), close() }`. It never requires `electron`.
- `server/http.cjs` serves the built UI and one WebSocket at `/ws`. A window that shows a [remote desktop](#remote-desktops) opens another one for it.
- `GET /media?thread=&path=` returns a local picture, video or sound that a message points to, with ranges. It needs the session cookie, refuses requests from other origins, takes its type from the extension of the real file and answers 404 for anything else. `electron/media.cjs` resolves the path. `GET /media?server=&path=` returns the same kinds of file from a connected server over SFTP, regular files only.
- Request frame `{ id, module, action, payload }`. Reply `{ id, ok, value }` or `{ id, ok: false, error, detail? }`. Push frames have `event` and no `id`.
- Loopback only. Check Host and Origin on every request and upgrade. A launch token in the URL is exchanged for an HttpOnly SameSite=Strict cookie and removed from the address bar.
- One runtime per profile. `runtime.json` in the profile holds pid, port and token. A second launch (browser or Electron) attaches to the live runtime and takes over a stale file.
- `src/lib/api.ts` exports `call(module, action, payload)`, `listen(handler)` for push frames, and a `connection` state (`connecting | open | lost`) with automatic reconnect.

The error string stays compatible with existing clients. The optional detail object on the rejected Error contains a sanitized message and, when known, positive integer position, line or change. SQL positions count UTF-16 code units from 1 within the original submitted statement. Line numbers and the failed change in a batch also start at 1. Missing coordinates mean the driver could not locate the error.

## Commands

| Command           | Data                                        | Use                                       |
| ----------------- | ------------------------------------------- | ----------------------------------------- |
| `npm run dev`     | real profile                                | daily work in the browser with hot reload |
| `npm run demo`    | temporary seeded profile, scripted provider | testing everything without accounts       |
| `npm run desktop` | real profile                                | Electron window                           |

## Interactions replace native dialogs

The runtime asks the user through any connected client. Modules receive `ui`:

- `ui.confirm({ title, detail, confirm, tone })` resolves to a boolean.
- `ui.pick({ kind: 'folder' | 'file' | 'save', title, extensions, name })` resolves to an absolute path or null.
- `ui.password({ title, detail, temporary, signal })` resolves to `{ secret, remember }` or null. `temporary` hides the option to remember it.

Push `{ event: 'interaction', request: { id, type: 'confirm' | 'pick' | 'password', ... } }` and `{ event: 'interaction-closed', id }`. Answer with `call('ui', 'resolve', { id, value })`. `call('ui', 'pending')` lists open requests after a reconnect. `call('ui', 'browse', { path })` returns `{ path, parent, roots, entries: [{ name, path, directory }] }` for the in-app picker. No connected client means the answer is no.

Secrets cross this protocol in one direction only, from the person to the runtime. A form sends what was typed as `credential: { secret, remember }`, accepted by `databases` `add`, `edit` and `test` and by `servers` `save` and `test`. Every other action refuses it. When a password is missing later, the runtime asks with a `password` interaction, which carries a label and never the answer. The runtime keeps a password in memory, and seals it with DPAPI (CurrentUser) when the person chooses to remember it. No reply, push, profile, log or error contains one.

## Threads

Existing `workspace` actions stay. A turn row now carries `items`, and a thread carries `settings`, `queue` and `requests`.

    settings: { provider: number, model: string, effort: string, access: 'plan'|'ask'|'edits'|'full' }

- `workspace.defaults {}` returns the last composer settings. Sending any settings fields saves defaults without modifying existing threads.
- `workspace.usage { force }` reads provider limits and returns when done. `workspace.list` carries them as `limits`, with `limitStatus` per provider: `off`, `none`, `checking`, `ready` or `unavailable`, and `accounts: { [provider]: { plan, resets, expires } }`. A limit is `{ provider, label, used, reset, minutes }`.
- `workspace.usage { op: 'reset', provider: 0 }` spends one saved Codex reset. It returns `reset`, `nothingToReset`, `noCredit` or `alreadyRedeemed`. Clients ask the person first.
- `workspace.analytics` returns the usage report and edits prices. See [Usage](usage.md). `{ op: 'read', days, force }` starts reading CLI session files and returns `{ reading, done, total, failed }` or null. Progress follows as `{ event: 'usage', reading, done, total, failed }`.
- `workspace.titles { value }` reads or sets whether the model names new threads. The title changes later, with a `thread` event.
- `workspace.captures { value }` reads or sets when a model may take [pictures of local pages](attachments.md#pictures-of-local-pages): `off`, `request` (the default) or `changes`. It applies from the next message.
- `workspace.projects { op: 'list', refresh }` returns `{ folder, name, hue, picture, icon, missing }` per registered folder. `picture` is a data URL, `null` to follow `icon` (the one found in the folder) or `''` for initials. `{ op: 'edit', folder, name, hue, picture }` changes only the fields it carries and accepts PNG, JPEG or WebP data URLs up to 256 KB. `{ op: 'remove', folder }` archives its threads and unregisters it without touching files. Changes push a `projects` event.
- `workspace.configure { id, ...settings }` persists the composer choices for the thread and becomes the default for new threads.
- `workspace.send { id, prompt, attachments }` uses thread settings. While a reply runs it queues; `{ steer: true }` adds the message to the running turn when the provider supports it.
- `workspace.sendQueued { id, item }` sends a queued message now, with its own images. The current draft is not touched.
- `workspace.unqueue { id, item }` returns the text and restores any queued images to pending attachments. `workspace.stop { id, turn }` interrupts.
- `workspace.respond { id, request, option, answers }` answers an approval or a question.
- `workspace.respond` on a request with `learn: true` also takes `reasons: { [question]: string }`, or `skip: true` to answer without them.
- `workspace.learn { id, value }` turns [Learn mode](learning.md) on or off in a thread, and `workspace.learnDefault { value }` reads or sets it for new ones. A loaded thread has `learn` and `tutor`, the ID of its tutor or null.
- `workspace.tutor { id, request, question }` opens the tutor and returns its thread. `{ quiz, index }` and `{ card }` ask about something else, and nothing opens it empty. The tutor's row has `owner` and `helper: 'tutor'`.
- `workspace.quiz { id, op: 'start', all }` returns `{ id, thread, state, error, questions: [{ question, file, given, ok, note, answer }] }` for what a commit would hold. `state` is `writing`, `ready`, `grading`, `graded`, `none`, `skipped` or `failed`. `answer` is the expected one and comes only with a grade. `get`, `answer { answers }` and `skip` take `quiz`. Changes are pushed as `{ event: 'quiz', quiz }`.
- `workspace.review { op: 'list' }` returns up to five due cards. `known`, `again` and `remove` take `card` and return how many are left. `workspace.list` has the same number as `review`.
- `workspace.new { server }` creates a thread beside a server. It has no folder, starts with `ask` access and carries `server` in its row and when loaded. It grants nothing by itself.
- `workspace.settle { id, value }` marks a thread done; new activity brings it back.

Turn rows include `model`, `effort`, `usage: { input, output, cacheRead }` and `attachments: [{ id, name, url }]` with data URLs. Draft attachments include `preview`, a data URL up to 1.5 MB or null. Queued messages can include attachments. Thread load returns `context: { used, size } | null` when the provider reports context usage.

### Turn items

Every item has `{ id, kind, status: 'running'|'done'|'failed'|'declined', started, finished }`.

| kind        | fields                                                                 |
| ----------- | ---------------------------------------------------------------------- |
| `user`      | `text` (steered user message)                                          |
| `text`      | `text` (markdown)                                                      |
| `reasoning` | `text`                                                                 |
| `command`   | `command, cwd, output, exitCode`                                       |
| `edit`      | `files: [{ path, change: 'add'                                         | 'update'                 | 'delete', diff, added, removed }]` |
| `tool`      | `server, name, input, output, resource?: { kind: 'servers'             | 'databases', id, name }` |
| `search`    | `query`                                                                |
| `plan`      | `steps: [{ text, status: 'pending'                                     | 'running'                | 'done' }]`                         |
| `choice`    | `question, answer, why, marked`. A decision in Learn mode              |
| `subagent`  | `title, text`. Subagents that hwork runs add `thread, provider, model` |
| `notice`    | `level: 'info'                                                         | 'warn'                   | 'error', text`                     |

### Requests

    { id, thread, turn, kind: 'approval'|'question', title, detail,
      command?, files?, resource?, options: [{ id, label, tone: 'primary'|'neutral'|'danger' }],
      questions?: [{ id, header, text, multi, options: [{ label, detail }] }] }

### Push events

- `{ event: 'item', thread, turn, item }` upserts a whole item. `{ event: 'delta', thread, turn, item, text }` appends to `text` or `output`.
- `{ event: 'turn', thread, turn }` upserts turn metadata without items.
- `{ event: 'request', request }` and `{ event: 'request-closed', thread, id }`.
- `{ event: 'thread', id }` means reload that thread. `{ event: 'threads' }` means reload the list.
- `{ event: 'term', id, closed: true }` means a window closed that local shell.
- `{ event: 'grants', thread }` means that thread's resource access changed.
- `{ event: 'database-session' | 'database-log', id }`, `{ event: 'database-task', task }` and `{ event: 'database-task-removed', id }` report database engine sessions and background tasks. See [databases](databases.md#engine-session).

List rows add `status: 'idle'|'working'|'waiting'|'failed'`, `settled`, `unread`, `preview`, `model` and `stage`. `stage` is `blank` while a thread holds nothing, `draft` while it has text or images but no message was sent, and null afterwards. Clients leave blank threads out of the list, and the runtime deletes those older than a day when it starts. A [subagent](orchestration.md) row has `owner`, the thread it works for, and `branch` when it runs in a worktree. A turn that subagent reports started has `reports: [{ thread, title, status }]`. A turn that hwork started to go on with a cut-off reply has `resumed: true`. `stop` without `turn` stops the foreground reply of that thread.

## Providers

`call('providers', 'catalog')` returns one row per provider: `{ index, name, installed, version, path, auth: 'ready'|'signin'|'unknown', default: string, models: [{ id, label, efforts: [], effort }], error }`. Rows also carry setup hints (install, login, command), optional unsupported reasons and optional launchModes. Refresh probes installed executables again. Profiles accept a launchMode only from the registry allowlist. Executable selection still requires a runtime pick or detection token.

`call('providers', 'updates', { op })` returns `{ enabled, checking, rows: [{ provider, current, latest, behind, canUpdate, command, state }] }`. `state` is null or `{ phase: 'queued'|'waiting'|'installing'|'done'|'failed', active, replies, error }`. `list` returns what is known. `check` looks again when the last look is over an hour old, or always with `force`, unless checks are off. `start` and `cancel` take a `provider`, and `automatic` turns checks on or off with `value`. A client never sends a command or a version. Every change is pushed as `{ event: 'provider-updates', value }` with the same shape. See [Updates](providers.md#updates).

`call('release', 'update', { op })` covers new versions of hwork itself. It returns `{ supported, current, latest, phase: 'idle'|'checking'|'downloading'|'ready'|'waiting'|'installing'|'failed', percent, replies, error }`, which the `release` push repeats on each change. `supported` is false outside the [installed app](installer.md#updates). `check` asks GitHub at most every four hours unless `force` is true, and downloads what it finds. `install` waits until no reply is in progress, or not at all with `now: true`, and then closes the runtime. `cancel` ends that wait. `status` only reads.

Provider IDs are append-only indexes into `electron/providers/names.json`. Codex, Claude and OpenCode retain 0, 1 and 2. Older provider and preset arrays gain missing defaults on read. An index can represent an unavailable adapter. Catalog availability and session capabilities are separate.

`electron/providers/{codex,claude,opencode,acp,pi}.cjs` export `start(options, sink)` returning `{ send, steer, interrupt, respond, close }`. A session stays alive between turns and closes after an idle period. `sink` receives items, deltas, requests, usage, limits and completion in the shapes above.

`options.instructions` is what hwork tells the model of a chat, composed in `electron/agent/instructions.cjs`. `workspace.instructions { id }` returns the same text for the interface. See [providers](providers.md#instructions) for how each one receives it.

## Agent access to resources

`electron/agent/index.cjs` exports `createAgentTools({ root, servers, databases, ask })` returning `{ handle(req, res), endpoint(thread, turn, instructions?), grants(action, payload), close() }`. It is an MCP server over streamable HTTP mounted at `/mcp/`, with a bearer token per thread run.

- Tools: `list_resources`, `db_schema`, `db_query`, `db_execute`, `ssh_run`, `ssh_read_file`, `ssh_list_files`, `terminal_run`, `terminal_read`, `terminal_input`, `desktop_screenshot`, `desktop_click`, `desktop_drag`, `desktop_type`, `desktop_key`, `desktop_scroll`. The terminal ones type in a shell the person can see. See [Servers](servers.md#chat-beside-a-server). On SFTP and FTP servers only `ssh_read_file` and `ssh_list_files` work. The desktop ones work on [remote desktops](servers.md#chat-beside-a-remote-desktop), where nothing else does. They answer with a text and an `image` block.
- A grant is `{ thread, kind, resource, level: 'read'|'write', expires }`. Every call checks thread, resource, level, expiry and that the connection is unchanged.
- Without a grant, the tool raises an approval in the thread with Once, For this chat (1 hour) and Deny. The agent waits for the answer.
- `call('grants', 'list' | 'set' | 'revoke', ...)` manages them from the UI. Revoking cancels work in flight.

## Remote desktops

`/desktop?server=<id>` is a WebSocket with the cookie and Origin checks of `/ws`. It works while that server is connected and closes with 4004 otherwise. It does not count as a window. Any number of windows can follow the same desktop.

From the runtime, text is JSON:

| Message                       | Meaning                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- |
| `{ size: { width, height } }` | The picture has this size from now on and starts empty.                     |
| `{ cursor }`                  | `'default'`, `'hidden'` or `{ image, x, y }`, a data URL with its hot spot. |
| `{ clipboard }`               | Text copied on the server. Only the window used last gets it.               |
| `{ ended }`                   | The session is over, with the reason of the server or an empty text.        |

Binary messages start with a byte that tells what they are. Numbers are little endian.

- 1, a picture: a zero, the number of areas (uint16), then x, y, width and height of each (uint16) and their RGBA pixels in the same order. The next one comes after `{ next: true }`. Until then changes add up, so a slow window skips pictures.
- 2, sound: the number of channels (uint8), two zeros, the sample rate (uint32) and signed 16-bit samples. Only the window used last gets it.

To the runtime, all JSON:

- `{ next: true }` asks for the next picture.
- `{ size: { width, height, scale } }` asks the server for another size, in pixels and percent.
- `{ input: [...] }` carries up to 256 events: `['key', scancode, down]`, `['move', x, y]`, `['button', 0-4, down]`, `['wheel', vertical, amount, deltaMode]`, `['locks', bits]` (scroll 1, num 2, caps 4, kana 8) and `['release']`, which lets go of everything. Invalid ones are ignored.
- `{ paste: text }` puts text in the clipboard of the server. Later input waits until the server has it.

The row of a desktop in `call('servers', 'list')` has `chats: [{ thread, state, spot }]`, the chats whose current reply touches it. `state` is `asking`, `looking`, `using` or `stopped`, and `spot` is the pixel of the desktop it acts on, or null. A `servers` push tells about changes. A key, a button or the wheel from any window stops a chat in `using`, and `call('servers', 'takeover', { id })` stops all of them. A stopped chat stays so until its reply ends.
