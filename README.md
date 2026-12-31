# hwork

Windows desktop workspace built with Electron, SvelteKit, TypeScript and Tailwind CSS. The default desktop starts with a local thread. Provider calls, edits, transfers and commands can affect real accounts or files. Open only trusted folders and executables.

See the [Windows migration checklist](docs/replacement.md) before switching from H3.

## Start

On Windows install Node 22.23 or newer and run **npm ci** in a clean checkout. Choose a launcher.

- **Open hwork web.cmd** or **npm run web** opens the real workspace in a Chrome or Edge window of its own, without tabs or a terminal. It rebuilds the interface only when the code changed. Add **--tab** for a normal tab. See [the web version](docs/web-dev.md).
- **npm run dev** opens it with hot reload, for working on hwork itself.
- **npm run demo -- --port 5234** opens a temporary workspace with synthetic data and scripted replies. Add **--no-open** to print a private sign-in URL. See [browser development](docs/web-dev.md).
- **npm run desktop** builds and opens Electron. **npm start** reuses the last build. **Open hwork.cmd** builds if needed.
- **npm run installer** makes `artifacts/installer/hwork-setup-<version>.exe`. See [installer](docs/installer.md). The installed app updates itself.
- **npm run release** publishes that installer on GitHub for the installed copies.
- In the unpacked Windows x64 distribution, keep the application folder together and run **hwork.exe**. It includes its own runtime.

Browser and Electron share the hwork profile and attach to the same running instance. Keep the launch URL private. Git operations require Git on PATH. Configure and sign in to your provider CLI before a real turn, which can incur charges.

## Work

**Ctrl+K** finds threads, messages, servers, tables, saved queries and actions. **Ctrl+1**, **Ctrl+2** and **Ctrl+3** switch between Threads, Servers and Databases. Shortcuts can be changed in Settings (**Ctrl+,**).

- **Threads** lists the conversations of every project, grouped by Working, Pinned, Open and Settled. Ctrl+N starts one in the current project. The project selector under an empty prompt moves it to another folder.
- **Composer:** type **@** for files, servers and databases, **/** for commands, and paste or drop an [image](docs/attachments.md). Choose the model, reasoning effort and access below the text. Shift+Tab cycles through Plan, Ask first, Auto edit and Full access.
- **While it works:** Enter queues the next message, Ctrl+Enter sends into the running reply where the [provider](docs/providers.md) supports it, and Esc stops. Approvals and questions appear on the composer. Number keys answer them.
- **Side panel:** review and commit [changes](docs/git.md), browse [files](docs/files.md) with Ctrl+P, and open a [terminal](docs/terminal.md) with Ctrl+J.
- **Subagents:** ask a chat to use other models and it delegates to them. See [subagents](docs/orchestration.md).
- **Learn mode:** decide without seeing what the model prefers, with a tutor, a short quiz before a commit and a review of what you missed. See [Learn mode](docs/learning.md).
- **Resources:** connect a [server](docs/servers.md) (SSH, SFTP, FTP or Remote Desktop) or [database](docs/databases.md) once. A chat asks before using it. **Servers and databases** under the composer grants one thread read or write access for an hour. On a remote desktop that means [taking screenshots, or clicking and typing too](docs/servers.md#chat-beside-a-remote-desktop).
- **Usage** stays visible in the bottom bar. Select it for the full [report](docs/usage.md). The calendar button opens [scheduled tasks](docs/scheduler.md) and the archive.

## Development

Use **npm run demo** to exercise the shared runtime with scripted replies. Desktop changes require a build when Electron serves the static UI. After a successful build, **npm run package:windows** stages a unique unpacked application and runs the isolated desktop smoke against it. See [architecture](docs/architecture.md), [design](docs/design.md) and [verified scope](docs/status.md).

## Credits

The list of places where a project keeps its icon, in `electron/projects.cjs`, adapts H3 Code's `ProjectFaviconResolver`. The provider marks originate in H3 Code's mobile context chip assets. The shortcut rules in `src/lib/chat/composer.ts` adapt the pure keyboard logic from H3 Code's `apps/web/src/composer-logic.ts`. See [H3 license](H3-LICENSE.txt). The Usage screen, the reading of session files and the price rules adapt H3 Code's usage module. Model prices come from [LiteLLM](https://github.com/BerriAI/litellm) under its [MIT license](LITELLM-LICENSE.txt). The provider trademarks belong to their owners. The hwork wordmark and icon carry over from the original design.

The shared UI controls in src/lib/ui adapt [shadcn-svelte](https://shadcn-svelte.com/) under its [MIT license](SHADCN-LICENSE.txt). See [design conventions](docs/design.md). Remote desktops use [IronRDP](https://github.com/Devolutions/IronRDP) under its [MIT license](IRONRDP-LICENSE.txt). The bundled Geist and JetBrains Mono fonts use the [SIL Open Font License](FONT-LICENSES.txt).
