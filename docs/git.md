# Git workspace

Open a trusted local Git repository as a project and choose the Git panel. Use the repository root. The panel can initialize a new repository on the current folder's **main** branch. Git must be installed on PATH. No AI provider is required.

## Daily use

- **Changes** separates the index from the working tree. Click a file to inspect its diff. The plus and minus controls stage and unstage individual files. Untracked file previews are limited to regular files of at most 500 KiB. All diffs are capped at 512 KiB. Git marks binary data without rendering a text preview.
- Choose a **Commit author**, enter a message, select **Commit staged** and review the confirmation. Git commits the current index. Refresh if another editor has changed the index. Commit signing, hooks, repository-specific filters and conflict rules follow Git. Open only trusted checkouts.
- **History** shows 40 recent commits. The branch control lists local branches, switches branches and creates a branch from the current commit. The same view lists remotes and accepts a new HTTPS or SSH remote. Adding a remote changes the local repository configuration without contacting the server.
- Select the remote and choose **Fetch**, **Pull** or **Push**. Review the destination and authentication profile before confirming. Fetch uses the named remote. Pull is fast-forward only. Git checks whether local changes would be overwritten. Push publishes the current HEAD to that branch without force. Use `track: true` on push to set the upstream. Reconcile divergent histories in Git directly.
- Network actions require a single supported remote URL in the chosen direction. Embedded HTTP credentials, query strings, local file transfers, multiple push destinations and remote helpers are unsupported. The panel does not show passwords, private key material or network errors from remote processes.

In a thread with [Learn mode](learning.md), a commit from this panel asks about the change first. It can be skipped.

## Worktrees

1. Select **Worktrees** in the repository toolbar. The list includes the primary checkout and linked worktrees. Missing, bare and current entries cannot be opened from this list. A lock protects Git worktree metadata from pruning. It does not make files read-only.
2. Enter a new branch name and choose **Create worktree**. Confirm the exact source commit, branch and proposed sibling folder in the confirmation dialog. A unique suffix avoids collisions. The operation uses the checked-out commit and leaves staged and unstaged changes in the original folder. An initial commit is required. Git hooks, checkout filters and local configuration still apply.
3. Choose **Open project** for the desired checkout. Confirm the trust prompt. This registers the folder and starts a new thread through the normal project flow. Git branches, references and object history are shared across the repository. Project settings, resource links and selected account overrides belong to each folder. The new folder receives no copied grants or overrides.

`removeWorktree` accepts the listed path, branch and head. It verifies repository membership before and after confirmation and rejects the primary, current, locked, dirty and ignored-file cases. Git removes the checkout without force and keeps the branch. Worktrees are local. A failed checkout can leave Git state to inspect. Refresh and check the repository before retrying. External changes and network-mounted drives are outside the ownership of this panel.

## Diff review

Select a staged or unstaged file, or choose **View diff** under **History**. The commit preview shows changes against the first parent, including an initial commit's added files. Each unified patch shows original and new line numbers for standard hunks, plus addition and removal totals. **Wrap** folds long lines on screen. **Hide context** removes unchanged lines from the preview. These operations leave the index and working files intact. Navigation controls appear when the current view exceeds 600 lines. The 512 KiB patch limit applies before pagination. Binary changes and combined conflict patches can show only raw Git metadata or lines without counts.

## Profiles

In **Authors & accounts**, create profiles, then choose the author and authentication account independently for each project. Adding a profile also selects it for the current repository. Removing one affects all projects. Repositories referencing a deleted profile require a new selection. Selecting **Git default** clears that override.

Author profiles use temporary Git author and committer environment variables for local commits. Authentication profiles select the identity to request from an existing HTTPS credential helper, or select an OpenSSH private key through the runtime file picker. Profiles and repository-to-profile mappings live in the desktop profile's git-profiles.json. The SSH key path stays in the Node runtime. Passwords and tokens are never collected by this panel. No global Git configuration is written.

- **HTTPS** requires an existing helper that respects credential usernames. Sign in through Git first. An external helper or provider ultimately determines the authenticated identity. Confirm your helper supports multiple accounts on the same host before pushing. The helper settings are limited to the current Git command. Custom HTTP extra headers and redirects are disabled for that command.
- **SSH** requires a verified known host. Explicit key selection uses batch mode, strict host checking, identities-only and no SSH config. Use an absolute hostname and the port when nonstandard. Unlock an encrypted key through the agent first. Use **Git default** for SSH config aliases.
- The panel checks the remote's effective host and protocol against the selected account. It checks the confirmed endpoint, branch, HEAD and selected account before transferring. The local Git and OpenSSH installations, credential helpers and repository configuration remain part of the trust boundary.

## Implementation

The runtime validates the project folder before calling the handler returned by `createGit(root, { ui, registerProject, push })`. The registration callback is internal to the Node runtime. `src/lib/git/ChangesPanel.svelte` takes `folder` and `thread` and keeps its state per folder in `state.svelte.ts`. Accounts for every project are managed in `src/lib/settings/GitAccounts.svelte`. Each call uses `call('git', action, {folder, ...args})`. The Node runtime drives the system Git executable with separate arguments, explicit literal pathspecs and bounded output.

The `worktrees` action reads the NUL-delimited porcelain list. `addWorktree` takes a new branch and the checked-out commit hash. The host chooses the destination and rechecks the commit after confirmation. `openWorktree` takes the listed path, branch and hash. The host verifies the listing, canonical target root and shared Git directory before registration. The `commitDiff` action accepts a full hash from the latest 40 history entries only.

- Reads: `status`, `refs`, `history`, `profiles`, `diff`.
- Local changes: `init`, `stage`, `unstage`, `commit`, `branch`, `switch`, `addRemote`.
- Profiles: `saveProfile`, `choose`, `removeProfile`. Without a `folder`, `profiles {}` returns `{ profiles }`, `saveProfile` returns `{ id }` and selects nothing, and `removeProfile { id, type, confirm: true }` also clears the profile from every project that chose it. With a `folder`, saving selects the profile for that repository.
- Transfers: `fetch`, `pull`, `push`. Use the selected endpoint from refs, current account ID or an empty string, branch and HEAD. Push additionally requires `confirm: true`.

## Runtime actions

- `clone { url, parent, account? }` accepts HTTPS or SSH, selects a matching account by ID, creates a fresh child named after the repository and returns its registered path. `init { folder, confirm: true }` initializes main in the selected folder.
- `identity { folder }` reads the effective Git name and email. Missing values are empty strings. Pass an existing profile ID to `saveProfile` to edit it. SSH saves open a file picker and never expose the key path in the profile list.
- Status includes upstream, ahead and behind. Each changed path has stagedAdded, stagedRemoved, added and removed. Binary counts are null on the affected side. Tracked totals come from up to two bulk numstat commands. Untracked counts use eight concurrent streams at most and a bounded metadata cache.
- Stage and unstage accept path or paths. Discard takes paths, restores the working tree from the index and permanently deletes selected regular untracked files. The caller must confirm first. Pass expected [{path,code,stamp}] from the reviewed status to refuse files that changed since. A mixed discard is not atomic. Commit accepts author {id,name,email} and refuses a different current choice.
- Diff and commitDiff accept nonnegative integer context, capped at 100000. `applyHunk { folder, path, patch, target }` accepts one unified hunk with matching file headers. Stage applies to the index, unstage reverses it there and discard reverses it on disk. The hunk must still exist in the current diff, otherwise the call fails without changes. Use lowercase targets. Renames and combined patches require whole-file operations.

## Verification

Run the local suite on Windows using `node --test tests/git.test.mjs`. It creates a disposable project and profile, exercises staging before and after the initial commit, previews diffs, switches branches and verifies profile persistence and rejection paths.

Run `node --experimental-strip-types --test tests/worktrees.test.mjs` for the isolated worktree and patch tests. They use a temporary repository and synthetic confirmation callbacks. Coverage includes creation, cancellation, switching between checkouts, account isolation, stale and forged requests, destination conflicts, initial and recent commit previews, and line numbering across files. Native dialog clicks and external repositories are not exercised.

The optional loopback HTTPS suite needs Git with OpenSSL support, git-http-backend and an OpenSSL CLI. Use `HWORK_TEST_OPENSSL` for an alternate executable path. The following PowerShell commands run it with an ephemeral certificate, a temporary bare repository, a fixture credential helper and two synthetic usernames.

```powershell
$env:HWORK_TEST_GIT_HTTPS='1'
try { node --test tests/git-https.test.mjs } finally { Remove-Item Env:HWORK_TEST_GIT_HTTPS }
```

Remote transfers and real credentials require separate validation. Keep routine tests offline.
