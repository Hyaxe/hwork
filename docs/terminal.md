# Windows project terminals

The runtime uses createTerminal({ checkFolder, ui, push }). Opening a terminal starts the selected shell immediately with your Windows permissions in the registered folder. Commands can access files outside it. Hiding the panel leaves shells running. Only trusted local users should have access to the runtime.

| Action | Payload | Result |
| --- | --- | --- |
| shells | {} | Array of { id, label }, installed IDs pwsh, powershell, cmd, bash (Git Bash) |
| list | { folder } | Array of { id, shell, title, exited, exitCode } |
| open | { folder, shell?, cols, rows } | { id, shell }, defaults to first available |
| attach | { id } | { output, exited, exitCode, title, cursor, reset, id, shell, running } |
| input | { id, text } | true |
| resize | { id, cols, rows } | true |
| close | { id } | true, stops and forgets the session |

Listen for { event: 'term', id, data, cursor } with raw terminal data and an absolute UTF-16 end offset. Metadata frames use empty data and carry title or exited: true and exitCode. Subscribe before attach and skip data already covered by the snapshot cursor. Reattach on reconnect or a cursor gap. Exited is a boolean and exitCode is null while running.

The host retains 262,144 UTF-16 units per terminal. A reset indicates trimmed output which can start inside an escape sequence. Up to four running shells and eight retained sessions share the runtime. Input accepts 65,536 units per write. Sizes range from 2 to 500 columns and 2 to 240 rows. Send Ctrl+C as U+0003. The foreground program determines how to respond.

The service checks registration and directory identity on requests. It loads node-pty on demand and disposes the ConPTY output worker and input socket on exit (recheck those internal handles when upgrading). Shutdown stops retained shells. Detached programs may survive. Shells inherit the environment except Electron, hwork and Node options. PowerShell requests SaveNothing when PSReadLine is loaded. Programs may keep independent logs. Terminal output is never a resource grant.

## Colours

The palette is the `--term-*` tokens in `src/app.css`: the hues of the app with about half of their chroma, and text a step below white. Excerpts of a terminal in a chat use the same ones. Programs that send exact RGB colours keep them.

Project terminals and SSH shells colour output that arrives in the default colour: links, addresses, dates, amounts and words such as error, warning and enabled (`src/lib/terminal/tint.ts`). Only the display changes. Text that already has a colour and full-screen programs are left alone, and copied text is the original. **Colour plain output** in the context menu turns it off for new output.
