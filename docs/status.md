# Windows desktop status

The default launch uses the Electron workspace. The earlier .NET application and its test results do not apply. The browser and desktop share one workspace. Windows supports the built checkout, an unpacked x64 folder and an unsigned [installer](installer.md). The installed app [updates itself](installer.md#updates). The other two do not.

## Reproduce

Use Node 22.23 or newer on Windows and install dependencies with npm ci. Run each command to completion before starting the next. Set HWORK_TEST_CODEX_LOCAL=1 for the isolated [Codex driver check](providers.md), HWORK_TEST_CLI_LOCAL=1 for the [session check](providers.md#drivers-and-verification) of the installed CLIs and HWORK_TEST_GIT_HTTPS=1 to include the local HTTPS test when Git and OpenSSL are available. Keep emulators, VMs and live accounts out of these checks.

1. npm test uses a single test worker. The last run used three partitions and passed 268 tests with two opt-in checks skipped. Coverage includes provider sessions with streaming, approvals, steering, queues and images, secret redaction across split output, thread drafts, the local HTTP and WebSocket transport, local Git operations and worktrees, file editing, Windows ConPTY, SSH host-key pinning, SFTP, tunnels, SQLite, resource grants with expiry and revocation, scheduling, usage, archive recovery and synthetic H3 import.
2. npm run check reported 0 errors and 75 warnings, mostly const-tag deprecations.
3. npm run build produced the static app. The generated SvelteKit root emits const-tag deprecation warnings.
4. npm run smoke starts a hidden Electron window with a disposable seeded demo. It sends a prompt, checks the scripted reply, switches to Servers and Databases and returns to Threads. Renderer console errors fail the run. The capture is artifacts/live-runtime.png.

5. npm run package:windows built an unpacked Windows x64 folder. Its hwork.exe passed the same isolated smoke test.
6. npm run installer built the setup program. It was installed silently for the current user in a temporary folder, the installed hwork.exe passed the smoke test, and uninstalling removed the files, shortcuts and registry entry and kept the profile. The wizard pages, a clean machine, upgrading over an older version and signing have not been tested.

## Additional Windows coverage

The local terminal tests exercised Command Prompt under Node and Electron. PowerShell interaction, Windows notification delivery, real sleep transitions, live attachment support and native approval dialogs remain unverified. Schedule tests use simulated time. A portable chat archive is a text export, not a full system backup.

## Browser development

`npm run web` was started against the demo: it built the interface, served it from a background process and the runtime ended by itself after the last client left. The app window itself, and its keyboard shortcuts, were not exercised in a visible browser.

[Web development](web-dev.md) and Electron use the same local runtime. The dev command opens the existing hwork profile. Demo creates a disposable profile and uses scripted providers. Run npm run test:e2e with installed Chrome or Edge.

Electron and Edge were also driven together against one disposable demo profile. The second process attached to the running runtime. A message sent in one window, an approval answered in the other and a terminal closed in either appeared in both.

## Settings

Settings, Changes and Files are integrated screens that call the local runtime. They were exercised in a browser against the synthetic demo and disposable repositories: defaults, appearance, shortcuts, provider configurations, usage and prices, schedules, archive, H3 import, export and restore, hunk and file staging, discard, commit, branches, history, worktree creation and removal, merge conflicts, and editing, creating, renaming and deleting files. A successful push or pull, SSH key accounts and Windows notification delivery remain unverified. OpenCode has no account quota probe. The usage report counts Codex and Claude session files on this computer. Subscription billing is outside it.

See [Settings](settings.md), [Git](git.md) and [Files](files.md) for behavior and limits.

Project names, colours, pictures, removal and restoring were tested with disposable folders and in the browser demo. The window buttons were captured in a real Electron window at one scale factor. Shortcuts were exercised in headless Edge; other browsers, Electron and other keyboard layouts may reserve some Alt keys.

## Database changes

Disposable SQLite tests exercise a single confirmation for a production batch, rollback after a later constraint failure, missing rows, composite indexes, draft connection tests and parameter-aware error locations. Network transaction and metadata paths still need live-engine verification.

## Database engine

The Databases area runs on the drivers of Antares SQL, vendored in `vendor/antares`. Synthetic tests and the demo use real SQLite and DuckDB files. PostgreSQL, MySQL, MariaDB, SQL Server and Firebird build and load but have not connected to a live server from hwork, and neither have TLS, Entra sign-in or a database behind an SSH tunnel. Chats keep the older isolated runner, which does not know DuckDB, Firebird, connection strings or Windows and Entra sign-in.

The connection dialog, explorer, query tabs, grids, table designer, object editors, import, export, schema comparison, diagrams and tasks were exercised with SQLite and DuckDB. Users, privileges, processes, server variables, routines of network engines, import formats other than CSV and native file dialogs have no live check. MySQL index prefix lengths and SQLite cancellation are not available, and tables without a key are read-only.

## Look

The interface uses Geist and code uses JetBrains Mono, both bundled. A profile that kept the earlier default fonts and sizes moves to the new ones. Screens were reviewed in headless Edge at 1480x924 and 1000x760, not on a range of displays or scale factors. See [design](design.md).

## Continuing a chat

[Handing a chat over](providers.md#working-with-a-turn) to another access mode, model, provider or fork was tested with synthetic providers that record what they receive. A first [eval](evals.md) with signed-in Claude and Codex carried out a plan after a change of access and of provider in 2 of 2 samples each. The code before failed its one sample of both. That is too little to compare models or products. The installed Codex 0.154.0, Claude 2.1.358 and OpenCode 2.6.7 kept their session from Plan to Auto edit with another model and back, with a disposable home and a model on loopback. Other versions and providers have not been checked. The [instructions](providers.md#instructions) of hwork reached each of those three exactly once, also after resuming. For the other ACP agents and Pi the instructions were only tested with synthetic processes, and none was watched through a real compaction. On Windows, Codex turns Auto edit into read-only access unless its own configuration sets a Windows sandbox.

[Checks from before the last edit](providers.md#working-with-a-turn) are named from recorded times, tested with synthetic turns and in the demo.

## Subagents

[Delegation](orchestration.md) between models was tested with synthetic providers over the real tool server and in the browser demo. No signed-in CLI has used it, so how well each model picks these tools is unknown.

## Learn mode

[Learn mode](learning.md) was tested with synthetic providers and in a headless browser with the demo, whose tutor and examiner are scripted: questions, reasons, the tutor, a failed and a passed quiz, the commit and the review. No signed-in model has used it, so the quality of the questions, the grades and the neutral wording is unknown. Changed files reach the quiz through real local Git in the demo.

## Provider updates

Updating a provider from Settings was tested with synthetic installers, including waiting for replies, cancelling, failures and holding new replies, and driven in the browser demo. On this computer the detection was checked against real npm installs of Codex and OpenCode and a native Claude, and `npm outdated` answered for both packages. No real CLI has been updated by hwork, and the version pages of Claude, Codex and Fx have not been contacted.

## Updates of hwork

The [updater](installer.md#updates) was tested with a synthetic source: spacing of checks, download progress, waiting for replies, cancelling, forcing and failures. electron-updater itself ran against a local feed, where it skipped the same version, discarded a file with the wrong hash and downloaded a newer one. The offer, the wait and a failed restart were driven in the browser demo. No version has been published yet, so the check against GitHub, the partial download, the silent install over an open hwork and the restart have not been tried.

## Provider expansion

Grok, Fx, Antigravity, Kiro, Pi and local ACP configurations have synthetic CLI coverage only. The disposable demo lists Grok, Antigravity and Kiro alongside the original three. Cursor and Muse remain unavailable because their H3 integrations require SDKs. Local registry entries require an installed agent and explicit launch arguments. Automatic registry installation, client terminals, agent-specific extensions, live sign-in, billing and actual permission enforcement remain unverified or unavailable. See [provider sessions](providers.md) for per-driver limits.

## Attached text and terminal colours

Cards for attached text, code colours in messages, the login text of later shells and terminal colours were tested with unit tests, the loopback SSH demo and headless Edge. The demo imitates how sshd prints the login text once per connection. No real server was used. The grid for attached rows was checked in a headless browser with a synthetic table of 20 columns.

## Media in replies

Pictures, the large view, a missing file and audio playback were exercised in headless Edge with synthetic files, and path rules, ranges and origin checks with unit tests. No signed-in model has produced one yet, and the Codex image generation item follows the schema printed by the installed CLI without a live run.

[Pictures of local pages](attachments.md#pictures-of-local-pages) were taken with the installed Chrome from synthetic pages, including redirects, sockets and frames towards hwork, a slow page and a stopped turn. Edge, macOS and Linux were not tried.

The bar of the large view, its zoom, dragging, thumbnails, copying and Escape were exercised in headless Chrome or Edge, and its place beside the window buttons was measured in a hidden Electron window.

Pictures on a server were opened in headless Chrome or Edge over loopback SSH. Remote video and audio were not played.

## Server stats

The live stats strip was exercised in headless Edge or Chrome with the demo, whose numbers are simulated, and with unit tests over loopback SSH. The sampling script itself ran under dash and bash on Windows, not on a real Linux server or BusyBox.

## FTP, SFTP and Remote Desktop

FTP ran against a loopback server written for the tests: browsing, editing, transfers, ranges, deletion around links, lost connections, a server with one seat, and explicit and implicit TLS with pinned, changed and mismatched certificates. No real FTP server was used, nor a certificate from a public authority. SFTP without a shell ran over loopback SSH.

Remote Desktop ran inside the whole app, in a headless browser, against the example server of IronRDP on loopback: Network Level Authentication, a refused password, the certificate question, pictures, resizing, keys, pointer, wheel, text copied both ways and a lost connection. TLS without that authentication, sound arriving in the runtime and the client inside Electron were checked without the interface. Client and server come from the same project, so this says little about other servers. No Windows computer, xrdp, domain account or real session was used. A jump host was checked without the interface too. Full screen and two windows on one desktop were checked with the demo. Hearing the sound, the keys that only full screen passes on, and other keyboard layouts were not tried by hand. The demo draws its desktop without any server.

## Chat beside a remote desktop

The tools, their permissions, taking the desktop back, the end of a reply, a desktop that changed its size and saved pictures were tested with unit tests against the simulated desktop. The questions, the ring, the notice, the picture in a reply and Stop were exercised in a headless browser with the demo, whose model is scripted. The real client sent clicks, a drag, accented text, an emoji, a combination and the wheel to the example server of IronRDP on loopback, which logged each at the expected pixel or key.

No signed-in model has used a desktop yet, so how well one finds its way, and how each CLI passes pictures on, is unknown. No real Windows session was used. Shortcuts on AZERTY and QWERTZ were only checked against tables.

## Chat beside a server

The chat, its approvals, the terminal it opens, moving it to another terminal and the way to and from Threads were exercised in a headless browser with the demo, whose model is scripted. The terminal control itself ran against Git bash and dash over loopback SSH on Windows, with exit codes, prompts, a refused password and Ctrl+C. cmd.exe worked by watching its prompt, without exit codes and with the text of the hook printed once. zsh, multi-line pastes in a real shell, a real Linux server and a signed-in model were not tested. The access list was checked with 33 synthetic entries, down to 900x620.

## Long requests

An approval for a long command was answered in headless Edge at 1224x1044, 1000x640 with the terminal open, 1000x600 and 900x420, using a synthetic request in the shape Claude Code sends.

## Drafts

Hiding empty threads, the Draft mark, its removal after clearing or sending, and the cleanup at startup were tested with unit tests and in a headless browser against the demo.

## Project picker

Searching, choosing with the keyboard or mouse, no match and returning the focus to the prompt were exercised in a headless browser against the demo.

## Limits and titles

Limits and model-written titles have synthetic CLI coverage. The installed Codex and Claude CLIs accepted the arguments with empty configuration folders and no network, up to the point where they ask for a sign-in. Neither feature has run against a signed-in account.

## Usage

The Usage screen offers what H3 Code does, drawn in its own dot style: limits with a forecast, plan and saved resets, cost and tokens per provider, type, speed, model, day and project, model details, and prices. It was driven in the browser demo with 70 days of synthetic session files, including filters, prices, model mapping and a simulated reset. Unit tests cover both session formats, compressed files, resumed and forked sessions, and interrupted reads. A synthetic 420 MB took about one second to read. Real session folders have not been read in tests, and no real reset has been used. Prices are a list bundled with the release and can be out of date.

## Replies cut off by closing

Going on with a reply after closing, after a crash and after the CLI ended first was tested with synthetic providers, including subagents. Closing and reopening the runtime was also driven in headless Edge with the demo. No signed-in CLI has resumed one yet.

## Boundaries

- **Providers** use persistent Codex app-server, Claude stream-json, ACP and Pi RPC sessions. Scripted child processes exercised two turns per original driver with inline permissions, text, command output and edits. Workspace tests cover defaults, recovery, queues, images, steering and scoped MCP routing. The demo simulates work across four temporary Git projects. No real provider, account, quota or external inference request was used for these checks. Live permission enforcement, resume, billing and tool interoperability remain unverified. See [provider sessions](providers.md).
- **Resource access** uses per-run MCP bearer credentials. Linked projects control discovery. Each tool requires a matching one-time or expiring thread approval. Loopback tests cover SQL and file reads, denied writes, identity changes, expiry and cancellation on revocation. A real provider has not exercised these tools. The demo shell and file tree are simulations behind an actual loopback SSH/SFTP connection.
- **Servers and databases** support password, password-only keyboard challenges, agent and private-key SSH authentication, jumps, SFTP, loopback forwards and automatic database tunnels. Passwords are typed in hwork's own forms and dialogs, in Electron and in the browser. Synthetic Windows tests exercised DPAPI, encrypted keys, jumps, SQL classification and real SQLite reads and writes. Windows agent integration, live PostgreSQL, MySQL/MariaDB, SQL Server, network TLS and remote query cancellation, and exact timestamp keys remain unverified against live engines. See [Servers](servers.md) and [Databases](databases.md).
- **Git and files** have disposable local coverage. Real credential managers, external remotes and system pickers are unverified. Editing supports existing UTF-8 files up to 1 MiB. Check the files guide for save and recovery limits.
- **History** was tested with synthetic H3 schemas only. No real user profile was opened. Batch import copies selected thread text and skips already imported messages. It does not reconstruct fork ancestry.
- Windows is the only tested target. Remembering a password needs Windows (DPAPI). Physical keyboard focus on chart points is unverified in a visible window. No Linux run, emulator, distribution signing, production performance benchmark or accessibility audit was performed.
