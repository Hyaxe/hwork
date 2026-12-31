# Local architecture

Browser and Electron load the same SvelteKit UI from a Node HTTP server bound to 127.0.0.1. The [protocol](protocol.md) defines the request, push, interaction and agent contracts. The isolated Electron preload exposes only window chrome flags. The desktop shell restricts navigation and sends external HTTP and HTTPS links to the system browser.

## Entry points

- server/http.cjs checks Host and Origin, exchanges a private launch token for an HttpOnly SameSite=Strict session cookie, serves build/ or Vite middleware and mounts /ws and /mcp/. Browser sockets require the exact Origin and cookie. Agent tools validate their separate bearer credentials. Production responses restrict scripts to the application and hashed bootstrap code.
- server/profile.cjs serializes startup with a local named pipe. runtime.json holds the owner PID, port and launch token. A second launcher authenticates the owner with a fresh challenge before attaching. A stale owner is replaced after exit. Keep this file private.
- server/runtime.cjs dispatches requests to services. server/ui.cjs manages file selection and confirmations across clients. With no connected clients, approval defaults to denial. Treat every renderer argument as untrusted. Only the runtime may spawn processes, manage credentials or authorize resource use.
- src/lib/api.ts reconnects after disconnects. Pending actions reject on a lost connection to avoid replaying writes. Clients refresh state and request pending interactions after reconnect. server/socket.cjs limits input frames to 6 MiB, bounds queued output and pings clients.
- electron/main.cjs starts or attaches to the server. In the installed app it also hands electron-updater to the runtime, where electron/release.cjs decides when to [check, download and install](installer.md#updates). electron/launch.cjs isolates smoke profiles. scripts/web.mjs runs [browser development](web-dev.md) with one origin for UI, hot updates and runtime traffic.
- src/lib/app/Shell.svelte mounts areas on demand. Thread and resource views stay mounted across switches. src/lib/chat/Composer.svelte saves the current draft. Replies and requests update through socket events. Manual project actions require a registered folder, with an existing local parent directory accepted for Git clone.
- The dev server prebundles editor, terminal, syntax highlighting and icon imports to keep first use from forcing a full reload. The [browser test](../tests/e2e/runtime.test.mjs) checks the navigation timestamp across first visits.

Settings dispatches provider changes to electron/profiles.cjs. The Usage page reads local aggregates from electron/analytics.cjs through workspace.analytics. electron/ledger reads the counters in Codex and Claude session files in a worker thread, keeps them in `usage.sqlite` and adds up the report there. The worker ends after 90 idle seconds. See [usage](usage.md).

## Storage and execution

The Electron userData directory holds workspace.sqlite, database catalog, local databases, Git profiles, server metadata and scratch space. Threads, answers, imported text, drafts, selected paths, saved queries and optional query history are plaintext. Protect the OS profile. Never paste secrets into chat. Passwords are typed in hwork, go once to the runtime and never come back to the interface. Remembered ones are sealed for the Windows user. See the individual module guides for connection lifetimes.

electron/workspace.cjs owns the SQLite thread store and volatile run and permission maps. Load returns at most 200 turns per page with a text budget. The foreground ID remains available on historical pages. electron/conversations.cjs handles literal case-insensitive search in cancellable batches, pagination, pins and forks. Copied turns carry no usage and stay out of Activity. Forks copy completed foreground text through one reply and preserve context exclusions. Project links remain visible by folder. Grants and native session bindings stay with the original thread. Provider updates coalesce over 160 ms. Progress checkpoints are written on the first update and at most every 2.5 seconds thereafter. Normal shutdown saves partial text. A finished turn commits its answer and reported usage. An interrupted run is marked on restart and goes on in a new turn once a window connects. `cut_turns` holds the runs to go on with and `resumed_turns` the turns started for it. Each thread has one foreground reply at a time. Threads run in parallel without a fixed limit. Child activity keeps the latest 32 step changes. Agent results enter the parent draft only by explicit action.

electron/providers/ holds persistent Codex app-server, Claude stream-json, shared ACP and Pi RPC adapters. The provider registry maps stable numeric IDs to local launches. They normalize output into the items described in the [protocol](protocol.md). electron/providers/pool.cjs keeps processes alive between turns, and a session-local relay carries the current turn's resource credentials so a process does not restart for each turn. Access modes are requests to the CLI, not OS isolation. Local CLI configuration, extensions and project files still matter. Start a fresh thread when switching accounts. See [providers](providers.md).

## Resource review

Global connections are independent of projects. Links control discovery. A thread needs an explicit, unexpired grant for the requested operation. The agent tools check connection identity and access at execution time. The runtime keeps resource passwords out of browser messages. Manual SQL and terminal operations have separate controls. A chat opened beside a server discovers that server without a project link, and still needs the grant.

## Migration and local data

Use [H3 import](history.md) for read-only access to selected H3 SQLite backups. This supports batches, optional archives, explicit project mapping, incremental append and transaction boundaries per thread. Older turns remain reachable with message paging. The [hwork archive](maintenance.md) is a different text-only format. It restores archived scratch copies and never reconnects credentials.

## Desktop services

The [terminal](terminal.md) is a per-project Windows process retained independently of its view. Approved [schedules](scheduler.md) spawn independent read-only tasks only while hwork is open. Attachments use a single-use, runtime [image grant](attachments.md). Windows completion alerts are opt-in and omit prompts, paths and thread titles. Ctrl+K opens the palette. Bindings are local preferences.

[Subagents](orchestration.md) are threads with an owner. `electron/orchestrator.cjs` starts them through the same send path as a user message, caps their access and returns their reports.

[Learn mode](learning.md) lives in `electron/learning.cjs`. Its tutor and examiners are threads with an owner, always with Plan access.

The Databases area runs the [Antares SQL](../vendor/antares/README.md) engine, bundled by `scripts/build-engine.mjs`, in a child process with one session per connection. Chats use the separate read-limited runner.

Each [remote desktop](servers.md#ftp-sftp-and-remote-desktop) runs in a worker thread of the runtime. Its pictures reach the windows over a WebSocket of their own, so they never delay the requests on /ws.

The Windows packaging script copies the installed Electron runtime, the static renderer, desktop service code and production dependencies from the lockfile into a fresh artifacts folder. `scripts/installer.cjs` wraps that folder in a [setup program](installer.md). It uses the same application profile name as the checkout. Each package smoke uses separate temporary userData and runs without a real provider or an active shell.
