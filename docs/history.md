# Import H3 conversations

## Windows workflow

1. Choose **Import from H3** from a new thread or **Settings → Local data**. Use **Choose backup** to open a trusted local SQLite backup. Prefer a consistent snapshot made by a SQLite-aware backup tool. Copying a live database without its write-ahead log can omit recent changes.
2. Filter by project or title. Archived threads and threads in archived projects are hidden until **Include archived** is checked. This switch refreshes the catalog and clears any selection. Deleted threads and deleted projects remain inaccessible.
3. Select individual rows or **Select all matches**. Selection persists across searches and pages. Check the total before importing. Use **Clear selection** to start over.
4. Choose **Scratch threads** or a single already registered hwork folder. Import each H3 project separately to map it to a different local destination. Opening an H3 backup never registers source paths as trusted projects.
5. Click **Import selected**. The importer commits one thread at a time. Stop or close the dialog to skip subsequent threads. Previously committed items remain available. Expand the report for individual errors or click a successful item to open it. Failed and unprocessed items stay selected for retry.

Only completed, nonblank user and assistant text is copied. V2 agent-created notices in the user role are skipped. Attachments, credentials, CLI sessions, permissions, repository configuration and inherited fork ancestry are not copied. Chats imported into a registered project can see that project's linked resources, subject to a fresh grant. The first message sent in an imported chat takes its latest messages along as context, up to 48,000 characters, if it goes to the same provider. hwork stores the copied text in plaintext in its user profile.

## Incremental copies

The importer stores a local thread mapping and a digest of the ordered message prefix in workspace.sqlite. The mapping uses H3 project and thread identifiers so a renamed backup is still recognized. Keep independent source histories separate if their IDs were reused. Select the same destination for repeat imports. An unchanged thread adds zero messages. An append-only extension adds just the new text. Local titles, drafts, archive choices and native replies stay intact. Newly imported messages appear after existing local turns.

A different destination, changed imported prefix or shorter source fails without changing the previous copy. The importer does not synchronize deletions, edits, moved conversations or renames. Older hwork copies created before the mapping table existed have no reliable source identity. The first import under the new mechanism can create another copy of those conversations.

## Implementation

- electron/history.cjs uses a native picker, file identity checks, read-only SQLite with trusted schema disabled, and a source transaction for each scan or copy. A live SQLite connection can still affect shared-memory reader marks. Use a backup. No silent source discovery or provider calls occur.
- Both projection layouts follow H3 Code's 005_Projections.ts, 055_OrchestrationV2.ts and orchestration-v2/ThreadSearch.ts. V2 normally joins the shared projection_projects table. V2 IDs take precedence over stale V1 rows, including tombstones. These references are read-only and have no runtime dependency. See the H3 license in the repository root.
- The renderer receives random selection keys, project labels and a file basename. Rescan invalidates old keys. The host rechecks thread and project eligibility at copy time. The target transaction writes turns marked Imported and the digest atomically. The workspace import action retains the original list and single-key API. Catalog mode adds a token for rescanning and releasing the source. Detailed copy mode returns the local thread ID, archive state and inserted count.
- The dialog renders up to 80 rows at a time. A backup supports up to 20,000 eligible threads. Each thread supports up to 20,000 completed message rows and 32 MiB of copied UTF-8 text. Individual source bodies are limited to 4 million UTF-16 code units, including the JSON envelope for V2. Exceeding a limit fails the affected operation. Very large source reads can occupy the main process until the current thread finishes.

## Checks

Run **node --test tests/history.test.mjs** for the synthetic Windows cases. These cover shared projects, stale V1 visibility, archive opt-in, deleted records, changed sources, typed selection keys, partial failures, folder registration, repeated imports, divergence and 801 messages across two backups. The two existing workspace H3 tests exercise the original API. Real profiles, attachments and fork reconstruction have not been tested.
