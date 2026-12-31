# Replacing H3 on Windows

The Windows application runs independently of the H3 checkout. Keep H3 available until the workflows you depend on have been checked on your machine. No account, provider session, SSH key, database password or access grant migrates automatically.

## First run

1. Keep the full Windows x64 folder together. Launch hwork.exe. A second launch focuses the existing window. Close a development instance before trying a packaged one. The [installer](installer.md) is unsigned and there is no updater.
2. Open Settings → Local data. Check the runtime, detected provider files and workspace integrity. This is an offline check, not a login test. Review executable paths in Providers. Use only trusted binaries. Provider operations can incur charges.
3. Register trusted folders. Import from a consistent SQLite backup in H3 history. Filter and select a project at a time when mapping to a folder. Include archives only when desired. Inspect counts, recent messages, old pages and subagent records before relying on the copy. The importer copies text and cannot recreate a live H3 session or a fork graph.
4. Pin important conversations. Use Ctrl+K for titles, Ctrl+Shift+F for messages and Ctrl+Shift+P for commands. Check that changing projects preserves drafts. Fork from a completed answer to work independently. Use Latest to leave a historical page.
5. Start new provider work in a trusted test folder. Recent uses eligible local history. Imported text is excluded. CLI session binds a new external session. Fresh session explicitly replaces a binding. Prompt only excludes prior chat history. The provider can still inspect its environment. Verify the selected model and read-only or edit mode before sending.
6. Review the repository author and authentication profile separately. A new worktree starts at a commit and excludes uncommitted changes. Open it as a new project only after verifying the path.
7. Configure server and database profiles manually. Verify host keys independently, use limited accounts, then link resources to the project. Confirming a one-time read reveals a result for review. Adding text to a draft saves it locally. Sending it to a provider is a separate action.
8. Enable notifications and scheduled tasks only as needed. Review each schedule, cost and access scope. Runs depend on the desktop staying open. After an interruption, check prior effects before sending a recovered prompt.
9. Export a text archive from Local data for portability. It is plaintext and may contain confidential information. It cannot recover credentials, drafts, attachments, schedules, usage or project settings. Keep the original profile and backups.

## Release gates

- **Locally verified** — Windows workspace navigation, messages, model selection logic, synthetic sessions and attachment checks, worktrees, Command Prompt, isolated SSH/SFTP, SQLite, loopback Git, archive handling and integration smoke. See [status](status.md).
- **Needs an authorized environment** — live provider sessions and billing, permission behavior, provider account changes, interactive dialogs, remote TLS and dialects, SSH agent authentication, Git helpers, original H3 data and production-size performance.
- **Engineering work left** — provider-native permission and question dialogs, real pause and resume of running jobs, agent tool integration beyond manually reviewed reads, advanced workspace integrations, linked devices, browser tools, voice, distribution signing, updates and Linux validation. See [settings](settings.md).

If an import fails, retain the original backup. Fix the input or destination and retry only the affected rows. If a provider run fails, review the saved partial answer, files and server-side effects first. Never replay a paid or mutating action simply because its result is missing.
