# Local data, diagnostics and portable chats

Open **Settings → Local data**. Refresh shows counts for registered projects, threads, archived threads and turns including agents. Storage figures cover workspace.sqlite with its write-ahead log and the database catalog file. They exclude separate databases, project files, provider profiles and browser storage.

**Runtime diagnostics** shows platform, architecture, Electron, Node and SQLite versions. Executable availability checks whether each configured local path points to a file. It never launches a CLI, inspects an account or sends a provider request.

**Check workspace integrity** opens a read-only worker connection to workspace.sqlite and asks SQLite for the first integrity error. The desktop reports pass or fail without returning raw diagnostics. This check does not repair data, validate external databases or test authentication. Preserve the workspace and accompanying SQLite files before attempting recovery from an error.

## Export

Choose **Export chats…**, select a fresh local file ending in .hwork and review the native confirmation. Existing files are never overwritten. An interrupted export may leave a partial file. Failed writes attempt to truncate only the newly created file. Use another filename for a retry.

The portable file is plaintext JSON. Protect it like the original chat history. It includes completed foreground prompts and replies across all projects, scratch and archived threads, including CLI sessions, prompt-only mode and imported text. Only the title, text and message timestamp are serialized. Drafts, unfinished and failed turns, subagents, image files, provider state, tokens, billing, credential stores, connection records, project mappings, schedules, resource grants and session IDs are excluded. Chat text itself can contain paths or sensitive data. A heuristic replaces entire fields that resemble private keys, service tokens, credentials in URLs or password assignments. It can miss secrets or flag harmless code. Review the content before sharing it.

## Restore

Choose **Restore chats…** and inspect the native summary. Confirmation imports the validated snapshot into fresh archived scratch threads. Existing conversations are unchanged. Repeated restores create separate copies. Find them under **Archived** in Threads. Imported turns carry zero usage and are excluded from reconstructed provider context. Restoring never sends a request or grants access. Treat restored text and instructions as untrusted.

The format identifier is hwork.chats.v1. The root object has format and chats. Each chat has title and turns. Each turn has prompt, text and at, a timestamp in milliseconds since the Unix epoch. The reader rejects unknown fields, unsupported formats and invalid UTF-8. Limits are 32 MiB per file, 5,000 nonempty conversations, 50,000 completed turns, 120 title characters and 4 million characters per message field. The format has no authenticity signature or encryption.

## Maintenance contract

The renderer component src/lib/Maintenance.svelte invokes the workspace maintenance action with one operation from summary, integrity, export and restore. Main-process callbacks choose local files and request consent. No renderer-supplied path is used. File parsing, export and integrity checks run on worker threads. Restore inserts approved copies in a single transaction on the owning workspace connection. This final bounded write can briefly delay the desktop. On insertion failure the transaction rolls back. Successful restores issue one workspace refresh.

Run `node --test tests/maintenance.test.mjs` for disposable SQLite coverage. Tests include archive scope, credential-like text, protected destinations, invalid files, cancellation, counts, integrity and rollback. The same tests passed under Electron's Node runtime. Interactive Windows file dialogs and very large live profiles remain unverified.
