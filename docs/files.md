# Project files

Use Files on a trusted local project. The Node runtime receives createFiles({ push }) and checks project registration in the dispatcher. Pass folder on every action. Paths are relative to that folder with forward slashes. Links, hard-linked files, .git metadata and unsafe Windows paths are rejected.

| Action         | Other fields                   | Behavior                                                         |
| -------------- | ------------------------------ | ---------------------------------------------------------------- |
| list           | path (empty at root), refresh? | Sorted items and partial flag                                    |
| search         | query, refresh?                | Up to 200 ranked path matches                                    |
| open           | path                           | UTF-8 text, version, eol, bom and sensitive                      |
| save           | path, version, text            | Verify the snapshot, write and return a fresh document           |
| selection      | path, version, start, end      | Reopen and slice an exclusive UTF-16 range of up to 32,000 units |
| create         | path, directory?, text?        | Create exclusively inside an existing directory                  |
| rename         | path, to, version?             | Move to an unused project path                                   |
| delete         | path, version?                 | Request the Windows Recycle Bin                                  |
| watch, unwatch |                                | Acquire or release a shared recursive folder watcher             |

Links in replies open here. `src/lib/files/link.ts` reads the path and line of `C:/work/a.ts:42`, `C:\work\a.ts`, `file:///C:/work/a.ts#L42` and paths relative to the project, also with spaces. A file outside the project shows a message instead, and network paths and other schemes open nothing.

Git check-ignore filters paths in batches where available. Ignore rules govern discovery only. Search skips common generated trees and scans up to 3,000 directories, 50,000 entries, 8,000 entries per directory and four million path characters. Queries accept up to 150 characters and 12 terms. Refresh after external changes if watching is unavailable.

Watchers coalesce events over 150 ms, invalidate search results and push { event: 'files', folder }. Git metadata and node_modules events are skipped. Balance watch with unwatch and call files.close() at shutdown.

Text may use any extension up to 2 MiB including encoded line endings and BOM. Invalid UTF-8 and NUL bytes are rejected. Mixed line endings become LF on save. A sensitive flag warns about likely secrets in names or content. Review selections before sharing them. Detection can miss secrets.

Version checks cover identity, timestamps and content. In-place writes preserve permissions and attempt recovery on failure. Concurrent external writers can still race a save. Windows deletion requests recycling through Microsoft.VisualBasic. Recovery depends on the volume and system settings. Other platforms unlink files and remove empty directories only.

Run node --test tests/files.test.mjs against disposable data.
