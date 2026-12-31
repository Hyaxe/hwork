# Settings

Open Settings from the gear in the status bar or with `Ctrl+,`. It covers the window and keeps the workspace behind it as it was. Search finds single settings and jumps to them. Escape clears the search first, then closes Settings.

- **General** sets the provider, model, reasoning effort and access for new threads, the key that sends a message, and notifications. It shows the version of hwork and [updates it](installer.md#updates). It also says when a model may take [pictures of local pages](attachments.md#pictures-of-local-pages), and turns [model-written titles](providers.md#thread-titles) and [Learn mode](learning.md) for new threads on or off. The defaults are one shared record. Changing the model or access inside a thread changes them too. Notifications are off until you turn them on, which asks the browser for permission. They appear only while hwork is in the background and never include message text.
- **Projects** lists the folders hwork works with. Each can have its own name, a picture and a color. Click, drop or paste a picture: it is cropped to a small square and kept in the workspace, never in the folder. Without one, hwork shows the icon it finds in the folder, such as `public/favicon.svg`, or the initials. **Remove project** archives its threads and leaves the files alone. Adding the folder again, or restoring one of its threads, brings the name and picture back. The project name at the top of a thread and the thread's context menu lead here too.
- **Appearance** changes text sizes, fonts, chat width and density at once. Geist and JetBrains Mono are bundled. The other fonts in the lists are the ones installed on this computer. Reset restores the look and keeps every other preference.
- **Providers** manages the three command line tools and their [named configurations](providers.md). Sign-in stays in each CLI. It also [updates them](providers.md#updates). "Sign-in found" means that credentials exist, not that hwork verified them.
- **Usage** shows what is left of each plan, and the cost and tokens of Codex and Claude on this computer and of all work in hwork. While it is open, L, C and T switch the view, 1 to 5 the period and R reads again. See [Usage](usage.md).
- **Git accounts** keeps commit identities apart from sign-in accounts and assigns both per project. See [Git](git.md). Global Git settings never change.
- **Shortcuts** rebinds workspace keys. Select a key and press the new one. If another action owns it, hwork asks before moving it. Keys used for text editing or kept by the browser and Windows are refused.
- **Data** holds [scheduled tasks](scheduler.md), archived threads, the [H3 import](history.md), and [export, restore and the integrity check](maintenance.md).

## Default keys

| Group       | Action                                  | Default              |
| ----------- | --------------------------------------- | -------------------- |
| Navigate    | Search everything                       | Ctrl+K, Ctrl+Shift+P |
| Navigate    | Go to Threads                           | Ctrl+1               |
| Navigate    | Go to Servers                           | Ctrl+2               |
| Navigate    | Go to Databases                         | Ctrl+3               |
| Navigate    | Filter the sidebar                      | Alt+S                |
| Navigate    | Open settings                           | Ctrl+,               |
| Navigate    | Manage projects                         | Alt+P                |
| Navigate    | Show usage                              | Alt+U                |
| Navigate    | Show keyboard shortcuts                 | Ctrl+/, F1           |
| Threads     | New thread                              | Ctrl+N, Ctrl+Shift+O |
| Threads     | Next thread                             | Alt+Down             |
| Threads     | Previous thread                         | Alt+Up               |
| Threads     | Next thread that needs you              | Alt+J                |
| Threads     | Add a project folder                    | Alt+O                |
| This thread | Write a message                         | Alt+L                |
| This thread | Choose the model                        | Alt+M                |
| This thread | Choose the reasoning effort             | Alt+E                |
| This thread | Choose what it may do                   | Alt+A                |
| This thread | Stop the reply                          | Ctrl+.               |
| This thread | Jump to the latest message              | Alt+End              |
| This thread | Rename                                  | F2                   |
| This thread | Pin or unpin                            | Alt+Shift+P          |
| This thread | Settle or reopen                        | Alt+Shift+S          |
| This thread | Archive                                 | Alt+Shift+A          |
| Panels      | Show or hide the sidebar                | Ctrl+B               |
| Panels      | Show or hide changes                    | Ctrl+Shift+G         |
| Panels      | Show or hide files                      | Ctrl+P               |
| Panels      | Show or hide the terminal               | Ctrl+J               |
| Panels      | Show or hide server and database access | Alt+G                |
| Tabs        | New query, terminal or thread           | Alt+N                |
| Tabs        | Close the tab or panel                  | Alt+W                |
| Tabs        | Reopen a closed query or table          | Alt+Shift+T          |
| Tabs        | Next tab                                | Alt+Right            |
| Tabs        | Previous tab                            | Alt+Left             |
| Tabs        | New connection, server or project       | Alt+Shift+N          |

With the chat of a server open, the keys to write, choose the model or effort, stop and jump to the latest message act on that chat.

**Tabs** act on the open area: query and table tabs in Databases, terminal and file tabs in Servers, the side panel in Threads. Alt+1 to Alt+9 open a thread or tab by its position.

Some keys are fixed inside one area, such as Ctrl+Enter in the SQL editor. The Shortcuts page lists them below the ones you can change. A focused terminal keeps every key except the three area keys, because shells use Alt themselves. The SQL editor keeps its Ctrl keys. A browser keeps a few keys, such as Ctrl+N, for itself, and the second default covers that case.

## Maintainers

`src/lib/settings/SettingsScreen.svelte` picks the page from `app.settingsPage`. Add a page to `pages` and each new setting to `entries` in `search.ts`. The entry id must match the element id of its row.

A shortcut is one line in `actions` in `src/lib/settings/shortcuts.ts` and one function in `run` in `src/lib/app/shortcuts.ts`. Search and the Shortcuts page pick it up from there.

`preferences.svelte.ts` keeps view choices in localStorage under `hwork.preferences.v2`, per browser or Electron profile. Values out of range fall back to their default. Never store credentials or permissions there. Provider paths, defaults, schedules and Git profiles belong to the runtime.

`shortcuts.ts` has no browser dependency. Run `node --experimental-strip-types --test tests/preferences.test.mjs` to check key matching, conflicts and refusals.

## Remaining work compared with H3

The reference checkout has 27 _chat.settings.* route files. Some represent informational or optional pages. This inventory comes from reading the source, not a runtime audit of enabled H3 features. Sidebar navigation and settings search reference H3's SettingsSidebarNav, settingsSearch, main.tsx and index.css. hwork retains independent Svelte components.

1. Provider sessions and approvals. Add account health, interactive questions and permission responses and richer per-model controls. Native session continuity is an opt-in composer setting.
2. Thread operations. Extend scheduling, interruption handling and notification preferences. Archiving and restoring already live in Threads.
3. Projects and source control. Extend per-folder defaults to actions, worktree layout and branch conventions. The repository panel includes worktrees, diff review, authors, authentication accounts and transfers.
4. Settings depth. Extend key remapping to contextual editors and expand themes, storage management and secret handling. Local data includes diagnostics, integrity checks, chat export and restore. Per-thread resource review remains mandatory regardless of global settings.
5. Optional integrations. Linked devices, remote environments, browser tools, voice, snapshots and experimental features need separate implementation and tests. SSH profiles and database connections have their own areas.
